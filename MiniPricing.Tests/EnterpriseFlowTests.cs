using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using MiniPricing.Data;
using MiniPricing.Services;
using Xunit;

namespace MiniPricing.Tests;

public class EnterpriseFlowTests
{
    private sealed class RoleTestAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var role = Request.Headers["X-Test-Role"].FirstOrDefault() ?? "Admin";
            var sub = Request.Headers["X-Test-Sub"].FirstOrDefault() ?? "checker@minipricing.vn";
            var claims = new[]
            {
                new Claim("sub", sub),
                new Claim("email", sub),
                new Claim("name", sub),
                new Claim("role", role)
            };
            var identity = new ClaimsIdentity(claims, "Test");
            var ticket = new AuthenticationTicket(new ClaimsPrincipal(identity), "Test");
            return Task.FromResult(AuthenticateResult.Success(ticket));
        }
    }

    private static WebApplicationFactory<Program> CreateFactory(string dbFile, bool withTestAuth)
    {
        return new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.ConfigureAppConfiguration((_, cfg) =>
            {
                cfg.AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["ConnectionStrings:DefaultConnection"] = $"Data Source={dbFile}"
                });
            });
            if (withTestAuth)
            {
                builder.ConfigureTestServices(services =>
                {
                    services.AddAuthentication(o =>
                    {
                        o.DefaultAuthenticateScheme = "Test";
                        o.DefaultChallengeScheme = "Test";
                    }).AddScheme<AuthenticationSchemeOptions, RoleTestAuthHandler>("Test", _ => { });
                });
            }
        });
    }

    private static async Task<(AppDbContext db, PricingService svc, MasterAndBiService msvc, SqliteConnection conn)> NewCtx()
    {
        var conn = new SqliteConnection("DataSource=:memory:");
        conn.Open();
        var opt = new DbContextOptionsBuilder<AppDbContext>().UseSqlite(conn).Options;
        var db = new AppDbContext(opt);
        await Seeder.SeedAsync(db);
        var tc = new TenantContext();
        return (db, new PricingService(db, tc), new MasterAndBiService(db, tc), conn);
    }

    [Fact]
    public async Task OrgsRegister_RequiresAuth_And_AdminRole()
    {
        var dbFile = Path.Combine(Path.GetTempPath(), $"minipricing_org_{Guid.NewGuid():N}.db");
        try
        {
            await using (var unauthFactory = CreateFactory(dbFile, withTestAuth: false))
            using (var unauthClient = unauthFactory.CreateClient())
            {
                var rUnauth = await unauthClient.PostAsJsonAsync("/api/orgs/register", new { name = "Spam Org" });
                Assert.Equal(HttpStatusCode.Unauthorized, rUnauth.StatusCode);
            }

            await using var authFactory = CreateFactory(dbFile, withTestAuth: true);
            using var client = authFactory.CreateClient();

            client.DefaultRequestHeaders.Add("X-Test-Role", "Sales");
            var rForbidden = await client.PostAsJsonAsync("/api/orgs/register", new { name = "NonAdmin Org" });
            Assert.Equal(HttpStatusCode.Forbidden, rForbidden.StatusCode);

            client.DefaultRequestHeaders.Remove("X-Test-Role");
            client.DefaultRequestHeaders.Add("X-Test-Role", "Admin");
            var rOk = await client.PostAsJsonAsync("/api/orgs/register", new { name = "Enterprise Tenant 2" });
            Assert.Equal(HttpStatusCode.OK, rOk.StatusCode);
        }
        finally
        {
            if (File.Exists(dbFile)) File.Delete(dbFile);
        }
    }

    [Fact]
    public async Task Healthz_And_SpaFallback_Return200()
    {
        var dbFile = Path.Combine(Path.GetTempPath(), $"minipricing_spa_{Guid.NewGuid():N}.db");
        try
        {
            await using var factory = CreateFactory(dbFile, withTestAuth: false);
            using var client = factory.CreateClient();

            var health = await client.GetAsync("/healthz");
            Assert.Equal(HttpStatusCode.OK, health.StatusCode);
            Assert.Equal("ok", await health.Content.ReadAsStringAsync());

            var spa = await client.GetAsync("/masters/product-costs");
            Assert.Equal(HttpStatusCode.OK, spa.StatusCode);
            var html = await spa.Content.ReadAsStringAsync();
            Assert.Contains("<div id=\"root\"></div>", html);
        }
        finally
        {
            if (File.Exists(dbFile)) File.Delete(dbFile);
        }
    }

    [Fact]
    public async Task MarginFloorGuardrail_BlocksActivation_WhenSkuBelowFloorMargin()
    {
        var (_, svc, _, conn) = await NewCtx();
        using (conn)
        {
            await svc.CreateListAsync(new CreateListDto(
                "PL-LOSS-TEST", "Bảng giá Lỗ test Floor", DateTime.Today, DateTime.Today.AddDays(10),
                ListType: "Channel", ChannelCode: "TIKTOK"), "maker@minipricing.vn");

            // DEN-MAN-HINH-PRO landed cost is 384,250đ + TikTok fees (~19%). Price 400,000đ is deep negative margin!
            await svc.SetPriceAsync("PL-LOSS-TEST", new SetPriceDto("DEN-MAN-HINH-PRO", "Retail-TikTok", 400_000m, ConfirmExtremeVariance: true), "maker@minipricing.vn");

            await Assert.ThrowsAsync<GuardrailBlockedException>(() => svc.ActivateAsync("PL-LOSS-TEST", "checker@minipricing.vn"));
        }
    }

    [Fact]
    public async Task StateMachine_And_ScopeIsolation_WorkProperly()
    {
        var (db, svc, _, conn) = await NewCtx();
        using (conn)
        {
            // Channel-specific TikTok list should NOT expire Base PL-2026-Q2 list
            await svc.CreateListAsync(new CreateListDto(
                "PL-TIKTOK-W1", "Chiến dịch TikTok", DateTime.Today.AddDays(-1), DateTime.Today.AddDays(15),
                ListType: "Channel", ChannelCode: "TIKTOK"), "maker@minipricing.vn");
            await svc.SetPriceAsync("PL-TIKTOK-W1", new SetPriceDto("DEN-MAN-HINH-PRO", "Retail-TikTok", 850_000m), "maker@minipricing.vn");

            await svc.SimulatePriceListAsync("PL-TIKTOK-W1", "maker@minipricing.vn");
            var afterSim = await db.PriceLists.FirstAsync(x => x.Code == "PL-TIKTOK-W1");
            Assert.Equal("MarginSimulated", afterSim.Status);

            await svc.SubmitForApprovalAsync("PL-TIKTOK-W1", "maker@minipricing.vn");
            var afterSub = await db.PriceLists.FirstAsync(x => x.Code == "PL-TIKTOK-W1");
            Assert.Equal("PendingApproval", afterSub.Status);

            // Non-privileged maker cannot self-approve
            await Assert.ThrowsAsync<InvalidOperationException>(() =>
                svc.ApprovePriceListAsync("PL-TIKTOK-W1", "maker@minipricing.vn", new[] { "PricingAnalyst" }, activateNow: true));

            // Checker approves & activates
            await svc.ApprovePriceListAsync("PL-TIKTOK-W1", "cfo@minipricing.vn", new[] { "FinanceDirector" }, activateNow: true);
            var afterApp = await db.PriceLists.FirstAsync(x => x.Code == "PL-TIKTOK-W1");
            Assert.Equal("Active", afterApp.Status);

            // Base PL-2026-Q2 remains Active because Channel scope differs!
            var baseQ2 = await db.PriceLists.FirstAsync(x => x.Code == "PL-2026-Q2");
            Assert.Equal("Active", baseQ2.Status);
        }
    }

    [Fact]
    public async Task DynamicSimulator_And_Competitor_And_BiReports_WorkEndToEnd()
    {
        var (_, svc, msvc, conn) = await NewCtx();
        using (conn)
        {
            var simPass = await svc.SimulateDynamicPriceAsync(new SimulatorRequestDto(
                "DEN-MAN-HINH-PRO", "B2B", "B2B-MOQ50", Qty: 60));
            var passJson = JsonSerializer.Serialize(simPass);
            Assert.Contains("\"verdict\":\"PASS\"", passJson);

            var simBlock = await svc.SimulateDynamicPriceAsync(new SimulatorRequestDto(
                "DEN-MAN-HINH-PRO", "TIKTOK", "Retail-TikTok", Qty: 1, PromoPct: 50m));
            var blockJson = JsonSerializer.Serialize(simBlock);
            Assert.Contains("\"verdict\":\"BLOCK\"", blockJson);

            var compRes = await msvc.ListCompetitorsAsync(null, null, null, 1, 15);
            Assert.Contains("HUB-USBC-8IN1", JsonSerializer.Serialize(compRes));

            var biRes = await msvc.GetBiReportsAsync();
            var biJson = JsonSerializer.Serialize(biRes);
            Assert.Contains("marginByTier", biJson);
            Assert.Contains("marginByChannel", biJson);
            Assert.Contains("healthBuckets", biJson);
        }
    }
}
