using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using MiniPricing.Data;
using Xunit;

namespace MiniPricing.Tests;

public class PlatformCopilotAndConsentTests
{
    private sealed class HeaderAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            if (!Request.Headers.TryGetValue("X-Test-User", out var uid) || string.IsNullOrWhiteSpace(uid))
            {
                return Task.FromResult(AuthenticateResult.NoResult());
            }

            var rolesRaw = Request.Headers.TryGetValue("X-Test-Roles", out var r) ? r.ToString() : "PricingAnalyst";
            var claims = new List<Claim>
            {
                new("sub", uid.ToString()),
                new("name", uid.ToString()),
                new("email", $"{uid}@minipricing.vn")
            };
            foreach (var role in rolesRaw.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                claims.Add(new Claim("role", role));
            }

            var identity = new ClaimsIdentity(claims, "TestScheme", "name", "role");
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), "TestScheme")));
        }
    }

    private static WebApplicationFactory<Program> CreateFactory(string dbFile) =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseSetting("ConnectionStrings:DefaultConnection", $"Data Source={dbFile}");
            builder.ConfigureAppConfiguration((_, cfg) =>
            {
                cfg.AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["ConnectionStrings:DefaultConnection"] = $"Data Source={dbFile}"
                });
            });
            builder.ConfigureServices(services =>
            {
                services.AddAuthentication(opts =>
                {
                    opts.DefaultAuthenticateScheme = "TestScheme";
                    opts.DefaultChallengeScheme = "TestScheme";
                }).AddScheme<AuthenticationSchemeOptions, HeaderAuthHandler>("TestScheme", _ => { });
            });
        });

    [Fact]
    public async Task ConsentEndpoints_EnforceTier1_And_PersistNd13Record()
    {
        var dbFile = Path.Combine(Path.GetTempPath(), $"mprc_consent_{Guid.NewGuid():N}.db");
        try
        {
            await using var factory = CreateFactory(dbFile);
            using var client = factory.CreateClient();

            var policy = await client.GetFromJsonAsync<JsonElement>("/api/v1/consent/policy");
            Assert.Equal("2026.1", policy.GetProperty("policyVersion").GetString());

            var bad = await client.PostAsJsonAsync("/api/v1/consent/accept", new
            {
                userId = "u-prc-1",
                email = "analyst@minipricing.vn",
                fullName = "Lê Analyst",
                consentProfileAndLogin = false,
                consentPreferencesAndAiHistory = true
            });
            Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);

            var ok = await client.PostAsJsonAsync("/api/v1/consent/accept", new
            {
                userId = "u-prc-1",
                email = "analyst@minipricing.vn",
                fullName = "Lê Analyst",
                role = "PricingAnalyst",
                systemCode = "MiniPricing",
                consentProfileAndLogin = true,
                consentPreferencesAndAiHistory = false
            });
            Assert.Equal(HttpStatusCode.OK, ok.StatusCode);

            // Đăng ký không cần đăng nhập, nhưng xem lại thì chỉ chính chủ.
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/v1/consent/me?userId=u-prc-1")).StatusCode);
            using var owner = factory.CreateClient();
            owner.DefaultRequestHeaders.Add("X-Test-User", "analyst");
            // Dòng do khách gửi kèm email này không tính cho tài khoản chưa xác minh email.
            var before = await owner.GetFromJsonAsync<JsonElement>("/api/v1/consent/me");
            Assert.False(before.GetProperty("hasAcceptedTier1").GetBoolean());
            var own = await owner.PostAsJsonAsync("/api/v1/consent/accept", new
            {
                email = "analyst@minipricing.vn",
                fullName = "Lê Analyst",
                consentProfileAndLogin = true,
                consentPreferencesAndAiHistory = false
            });
            Assert.Equal(HttpStatusCode.OK, own.StatusCode);
            var me = await owner.GetFromJsonAsync<JsonElement>("/api/v1/consent/me");
            Assert.True(me.GetProperty("hasAcceptedTier1").GetBoolean());
            Assert.False(me.GetProperty("hasAcceptedTier2").GetBoolean());
        }
        finally
        {
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            if (File.Exists(dbFile)) File.Delete(dbFile);
        }
    }

    [Fact]
    public async Task PricingCopilot_EnforcesRbac_And_ExecutesRealPricingTools()
    {
        var dbFile = Path.Combine(Path.GetTempPath(), $"mprc_copilot_{Guid.NewGuid():N}.db");
        try
        {
            await using var factory = CreateFactory(dbFile);

            // Guest has 0 tools & receives 401 Unauthorized
            using var guest = factory.CreateClient();
            var guestMeta = await guest.GetFromJsonAsync<JsonElement>("/api/v1/copilot/meta");
            Assert.Empty(guestMeta.GetProperty("allowedTools").EnumerateArray());
            var guestDenied = await guest.PostAsJsonAsync("/api/v1/copilot/chat", new
            {
                message = "Tra giá SKU DEN-MAN-HINH-PRO trên kênh TIKTOK"
            });
            Assert.Equal(HttpStatusCode.Unauthorized, guestDenied.StatusCode);

            // Pricing Analyst executes all 4 tools cleanly
            using var analyst = factory.CreateClient();
            analyst.DefaultRequestHeaders.Add("X-Test-User", "analyst-prc");
            analyst.DefaultRequestHeaders.Add("X-Test-Roles", "PricingAnalyst,SalesManager");

            var meta = await analyst.GetFromJsonAsync<JsonElement>("/api/v1/copilot/meta");
            Assert.Equal("PricingCopilot", meta.GetProperty("persona").GetProperty("botName").GetString());
            var names = meta.GetProperty("allowedTools").EnumerateArray().Select(x => x.GetProperty("name").GetString()).ToList();
            Assert.Contains("lookup_sku_price_by_channel_tier", names);
            Assert.Contains("simulate_margin_and_breakeven", names);
            Assert.Contains("list_competitor_dumping_alerts", names);
            Assert.Contains("create_deal_desk_override_draft", names);

            // 1. Lookup SKU price
            var lookupResp = await analyst.PostAsJsonAsync("/api/v1/copilot/chat", new
            {
                message = "Tra giá SKU DEN-MAN-HINH-PRO trên kênh TIKTOK"
            });
            Assert.Equal(HttpStatusCode.OK, lookupResp.StatusCode);
            var lookupJson = await lookupResp.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("lookup_sku_price_by_channel_tier", lookupJson.GetProperty("toolExecuted").GetString());
            Assert.Equal("DEN-MAN-HINH-PRO", lookupJson.GetProperty("entityCode").GetString());

            // 2. Simulate margin & breakeven
            var simResp = await analyst.PostAsJsonAsync("/api/v1/copilot/chat", new
            {
                message = "Mô phỏng biên lợi nhuận và điểm hòa vốn DEN-MAN-HINH-PRO kênh TIKTOK"
            });
            Assert.Equal(HttpStatusCode.OK, simResp.StatusCode);
            var simJson = await simResp.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("simulate_margin_and_breakeven", simJson.GetProperty("toolExecuted").GetString());
            Assert.Equal(6, simJson.GetProperty("table").GetProperty("rows").GetArrayLength());

            // 3. Competitor dumping alerts
            var compResp = await analyst.PostAsJsonAsync("/api/v1/copilot/chat", new
            {
                message = "Danh sách cảnh báo đối thủ bán phá giá dưới giá sàn"
            });
            Assert.Equal(HttpStatusCode.OK, compResp.StatusCode);
            var compJson = await compResp.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("list_competitor_dumping_alerts", compJson.GetProperty("toolExecuted").GetString());
            Assert.True(compJson.GetProperty("table").GetProperty("rows").GetArrayLength() >= 1);

            // 4. Deal Desk Override Draft (Confirm Card -> persists PriceOverrideRequest)
            var draftResp = await analyst.PostAsJsonAsync("/api/v1/copilot/chat", new
            {
                message = "Tạo phiếu ngoại lệ Deal Desk cho QUA-TANG-B2B-SET giá 390.000đ"
            });
            Assert.Equal(HttpStatusCode.OK, draftResp.StatusCode);
            var draftJson = await draftResp.Content.ReadFromJsonAsync<JsonElement>();
            var actionId = draftJson.GetProperty("pendingAction").GetProperty("actionId").GetString()!;

            var confirmResp = await analyst.PostAsync($"/api/v1/copilot/confirm/{actionId}", null);
            Assert.Equal(HttpStatusCode.OK, confirmResp.StatusCode);
            var confirmJson = await confirmResp.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("create_deal_desk_override_draft", confirmJson.GetProperty("toolExecuted").GetString());
            var ddCode = confirmJson.GetProperty("entityCode").GetString()!;
            Assert.StartsWith("DD-", ddCode);

            using var scope = factory.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var saved = await db.PriceOverrideRequests.FirstOrDefaultAsync(o => o.OverrideCode == ddCode);
            Assert.NotNull(saved);
            Assert.Equal("QUA-TANG-B2B-SET", saved!.ItemCode);
            Assert.Equal(390_000m, saved.RequestedPriceVnd);
        }
        finally
        {
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            if (File.Exists(dbFile)) File.Delete(dbFile);
        }
    }
}
