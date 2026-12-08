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

    [Fact]
    public async Task Wave23_Elasticity_Repricing_VersionDiff_BulkImport_And_SlaEscalation_Work()
    {
        var dbFile = Path.Combine(Path.GetTempPath(), $"minipricing_w23_{Guid.NewGuid():N}.db");
        try
        {
            await using var factory = CreateFactory(dbFile, withTestAuth: true);
            using var client = factory.CreateClient();
            client.DefaultRequestHeaders.Add("X-Test-Role", "Admin");

            // 1. Elasticity curve + Save scenario + Push to Draft
            var rEl = await client.PostAsJsonAsync("/api/v2/simulator/elasticity", new
            {
                itemCode = "DEN-MAN-HINH-PRO",
                channelCode = "TIKTOK",
                baseUnitVolume = 300,
                priceElasticityCoeff = -1.5m
            });
            Assert.Equal(HttpStatusCode.OK, rEl.StatusCode);
            var elJson = await rEl.Content.ReadAsStringAsync();
            Assert.Contains("optimalPoint", elJson);

            var rSc = await client.PostAsJsonAsync("/api/v2/simulator/scenarios", new
            {
                scenarioName = "Test Elasticity Push",
                itemCode = "DEN-MAN-HINH-PRO",
                channelCode = "TIKTOK",
                customerTierCode = "Retail-TikTok",
                qty = 1,
                basePriceVnd = 790000m,
                baseUnitVolume = 300,
                priceElasticityCoeff = -1.5m,
                simulatedPriceVnd = 759000m,
                projectedVolume = 318,
                projectedRevenueVnd = 241362000m,
                projectedGrossProfitVnd = 48000000m,
                netMarginPct = 15.2m,
                guardrailVerdict = "PASS"
            });
            Assert.Equal(HttpStatusCode.OK, rSc.StatusCode);
            var scDoc = JsonDocument.Parse(await rSc.Content.ReadAsStringAsync());
            var scId = scDoc.RootElement.GetProperty("id").GetInt64();
            var rPush = await client.PostAsync($"/api/v2/simulator/scenarios/{scId}/push-to-draft", null);
            Assert.Equal(HttpStatusCode.OK, rPush.StatusCode);

            // 2. Dynamic Repricing + Circuit Breaker + Outbox
            var rRep = await client.PostAsJsonAsync("/api/v2/repricing/run", new { applyToDraft = true });
            Assert.Equal(HttpStatusCode.OK, rRep.StatusCode);
            var repJson = await rRep.Content.ReadAsStringAsync();
            Assert.Contains("circuitTrippedCount", repJson);
            Assert.Contains("HUB-USBC-8IN1", repJson);

            // 3. Version Diff + Bulk Import + Exports (XLSX PK + PDF %PDF-)
            var rDiff = await client.GetAsync("/api/v2/pricelists/diff?baseCode=PL-2026-Q2&targetCode=PL-REPRICE-AUTO");
            Assert.Equal(HttpStatusCode.OK, rDiff.StatusCode);

            var rImp = await client.PostAsJsonAsync("/api/v2/pricelists/PL-REPRICE-AUTO/bulk-import", new
            {
                csvText = "ItemCode,Tier,Price\nGIA-DO-DUAL-ARM,Default,1249000",
                confirmExtremeVariance = true
            });
            Assert.Equal(HttpStatusCode.OK, rImp.StatusCode);
            Assert.Contains("\"imported\":1", await rImp.Content.ReadAsStringAsync());

            var rXlsx = await client.GetByteArrayAsync("/api/v2/repricing/export.xlsx");
            Assert.Equal((byte)'P', rXlsx[0]);
            Assert.Equal((byte)'K', rXlsx[1]);

            var rPdf = await client.GetByteArrayAsync("/api/v2/overrides/export.pdf");
            Assert.Equal((byte)'%', rPdf[0]);
            Assert.Equal((byte)'P', rPdf[1]);
            Assert.Equal((byte)'D', rPdf[2]);
            Assert.Equal((byte)'F', rPdf[3]);

            // 4. Approval Matrix & Manual SLA Escalation
            var rMtx = await client.GetAsync("/api/v2/approval-matrix");
            Assert.Equal(HttpStatusCode.OK, rMtx.StatusCode);
            Assert.Contains("MTX-L1-DEALDESK", await rMtx.Content.ReadAsStringAsync());

            var rEsc = await client.PostAsync("/api/v2/overrides/escalate-sla", null);
            Assert.Equal(HttpStatusCode.OK, rEsc.StatusCode);
        }
        finally
        {
            if (File.Exists(dbFile)) File.Delete(dbFile);
        }
    }
}
