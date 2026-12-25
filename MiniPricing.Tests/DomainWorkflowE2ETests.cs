using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Xunit;

namespace MiniPricing.Tests;

public sealed class DomainWorkflowE2ETests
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

    private static WebApplicationFactory<Program> CreateFactory(string dbFile, bool withAuth) =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.ConfigureAppConfiguration((_, cfg) =>
            {
                cfg.AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["ConnectionStrings:DefaultConnection"] = $"Data Source={dbFile}"
                });
            });
            if (withAuth)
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

    private static void AssertExcelMagic(byte[] bytes)
    {
        Assert.True(bytes.Length > 100);
        Assert.Equal((byte)'P', bytes[0]);
        Assert.Equal((byte)'K', bytes[1]);
    }

    private static void AssertPdfMagic(byte[] bytes)
    {
        Assert.True(bytes.Length > 100);
        Assert.Equal("%PDF-", Encoding.ASCII.GetString(bytes, 0, 5));
    }

    [Fact]
    public async Task Guest_CannotAccessProtectedPricingEndpoints_Returns401()
    {
        var dbFile = Path.Combine(Path.GetTempPath(), $"minipricing_e2e_guest_{Guid.NewGuid():N}.db");
        try
        {
            await using var factory = CreateFactory(dbFile, withAuth: false);
            using var client = factory.CreateClient();

            Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/healthz")).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/spa/pricelists")).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostAsJsonAsync("/api/spa/pricelists", new { code = "PL-GUEST", name = "Guest" })).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostAsJsonAsync("/api/v2/simulator/calculate", new { itemCode = "DEN-MAN-HINH-PRO" })).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/v2/pricelists/diff?baseCode=PL-2026-Q2&targetCode=PL-2026-Q2")).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/v1/export/pricing.xlsx")).StatusCode);
        }
        finally
        {
            if (File.Exists(dbFile)) File.Delete(dbFile);
        }
    }

    [Fact]
    public async Task DomainWorkflow_DraftPriceList_GuardrailFatFinger_SubmitApprove_Waterfall_Diff_And_Exports()
    {
        var dbFile = Path.Combine(Path.GetTempPath(), $"minipricing_e2e_wf_{Guid.NewGuid():N}.db");
        try
        {
            await using var factory = CreateFactory(dbFile, withAuth: true);
            using var client = factory.CreateClient();

            const string listCode = "PL-E2E-SHOPEE-26";
            const string sku = "DEN-MAN-HINH-PRO";
            const string tier = "Retail-Shopee";

            // 1. Create Draft Price List (Maker)
            client.DefaultRequestHeaders.Add("X-Test-Role", "PricingAnalyst");
            client.DefaultRequestHeaders.Add("X-Test-Sub", "maker@minipricing.vn");

            var createResp = await client.PostAsJsonAsync("/api/spa/pricelists", new
            {
                code = listCode,
                name = "Bảng giá Shopee E2E Workflow",
                effectiveFrom = DateTime.Today,
                effectiveTo = DateTime.Today.AddDays(30),
                listType = "Channel",
                channelCode = "SHOPEE",
                customerTierCode = tier
            });
            Assert.Equal(HttpStatusCode.OK, createResp.StatusCode);
            Assert.Equal("Draft", (await createResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("status").GetString());

            // 2. Anti-Fat-Finger Check (>35% price drop without confirmation must block with 400)
            var fatFingerResp = await client.PostAsJsonAsync($"/api/spa/pricelists/{listCode}/items", new
            {
                itemCode = sku,
                tier,
                price = 100_000m,
                confirmExtremeVariance = false
            });
            Assert.Equal(HttpStatusCode.BadRequest, fatFingerResp.StatusCode);
            var ffErr = (await fatFingerResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("error").GetString() ?? "";
            Assert.Contains("Anti-Fat-Finger", ffErr);

            // 3. Margin Floor Guardrail Check: confirm extreme drop to 400,000đ -> Simulate flags breach & Approve blocks with 422
            var belowFloorResp = await client.PostAsJsonAsync($"/api/spa/pricelists/{listCode}/items", new
            {
                itemCode = sku,
                tier,
                price = 400_000m,
                confirmExtremeVariance = true
            });
            Assert.Equal(HttpStatusCode.OK, belowFloorResp.StatusCode);
            var belowStatus = (await belowFloorResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("guardrailStatus").GetString();
            Assert.True(belowStatus is "FloorBreach" or "CriticalLoss");

            var simBadResp = await client.PostAsync($"/api/v2/pricelists/{listCode}/simulate", null);
            Assert.Equal(HttpStatusCode.OK, simBadResp.StatusCode);
            var simBadJson = await simBadResp.Content.ReadFromJsonAsync<JsonElement>();
            Assert.True(simBadJson.GetProperty("simulation").GetProperty("blockedByFloor").GetBoolean());
            Assert.True(simBadJson.GetProperty("simulation").GetProperty("floorBreachCount").GetInt32() >= 1);

            client.DefaultRequestHeaders.Remove("X-Test-Role");
            client.DefaultRequestHeaders.Remove("X-Test-Sub");
            client.DefaultRequestHeaders.Add("X-Test-Role", "Admin");
            client.DefaultRequestHeaders.Add("X-Test-Sub", "checker@minipricing.vn");

            var blockedApprove = await client.PostAsJsonAsync($"/api/v2/pricelists/{listCode}/approve", new { activateNow = true });
            Assert.Equal(HttpStatusCode.UnprocessableEntity, blockedApprove.StatusCode);

            // Reject back to Draft so Maker can correct price above margin floor
            var rejectResp = await client.PostAsJsonAsync($"/api/v2/pricelists/{listCode}/reject", new { reason = "Vượt ngưỡng Margin Floor" });
            Assert.Equal(HttpStatusCode.OK, rejectResp.StatusCode);
            Assert.Equal("Draft", (await rejectResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("status").GetString());

            // 4. Fix SKU price above floor -> Pass guardrail -> Submit -> Approve (Active)
            client.DefaultRequestHeaders.Remove("X-Test-Role");
            client.DefaultRequestHeaders.Remove("X-Test-Sub");
            client.DefaultRequestHeaders.Add("X-Test-Role", "PricingAnalyst");
            client.DefaultRequestHeaders.Add("X-Test-Sub", "maker@minipricing.vn");

            var healthyResp = await client.PostAsJsonAsync($"/api/spa/pricelists/{listCode}/items", new
            {
                itemCode = sku,
                tier,
                price = 790_000m,
                confirmExtremeVariance = true
            });
            Assert.Equal(HttpStatusCode.OK, healthyResp.StatusCode);
            Assert.Equal("Pass", (await healthyResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("guardrailStatus").GetString());

            var submitResp = await client.PostAsync($"/api/v2/pricelists/{listCode}/submit", null);
            Assert.Equal(HttpStatusCode.OK, submitResp.StatusCode);
            Assert.Equal("PendingApproval", (await submitResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("status").GetString());

            client.DefaultRequestHeaders.Remove("X-Test-Role");
            client.DefaultRequestHeaders.Remove("X-Test-Sub");
            client.DefaultRequestHeaders.Add("X-Test-Role", "Admin");
            client.DefaultRequestHeaders.Add("X-Test-Sub", "checker@minipricing.vn");

            var approveResp = await client.PostAsJsonAsync($"/api/v2/pricelists/{listCode}/approve", new { activateNow = true, note = "E2E approved" });
            Assert.Equal(HttpStatusCode.OK, approveResp.StatusCode);
            var approveJson = await approveResp.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("Active", approveJson.GetProperty("status").GetString());
            Assert.False(approveJson.GetProperty("simulation").GetProperty("blockedByFloor").GetBoolean());

            // 5. Simulator Waterfall Calculation
            var waterfallResp = await client.PostAsJsonAsync("/api/v2/simulator/calculate", new
            {
                itemCode = sku,
                channelCode = "SHOPEE",
                customerTierCode = tier,
                qty = 10,
                customUnitPriceVnd = 790_000m
            });
            Assert.Equal(HttpStatusCode.OK, waterfallResp.StatusCode);
            var wfJson = await waterfallResp.Content.ReadFromJsonAsync<JsonElement>();
            Assert.True(wfJson.GetProperty("netRevenueExVatVnd").GetDecimal() > 0m);
            Assert.True(wfJson.GetProperty("landedCostVnd").GetDecimal() > 0m);
            Assert.True(wfJson.GetProperty("channelFees").GetProperty("totalChannelFeeVnd").GetDecimal() > 0m);
            Assert.True(wfJson.GetProperty("breakEvenPriceVnd").GetDecimal() > 0m);
            Assert.True(wfJson.GetProperty("floorPriceVnd").GetDecimal() > 0m);
            Assert.Equal("PASS", wfJson.GetProperty("guardrail").GetProperty("verdict").GetString());

            // 6. Version Diff vs Base List
            var diffResp = await client.GetAsync($"/api/v2/pricelists/diff?baseCode=PL-2026-Q2&targetCode={listCode}");
            Assert.Equal(HttpStatusCode.OK, diffResp.StatusCode);
            var diffJson = await diffResp.Content.ReadFromJsonAsync<JsonElement>();
            Assert.True(diffJson.GetProperty("items").GetArrayLength() >= 1);

            // 7. Real Excel (.xlsx) & PDF (.pdf) Exports
            AssertExcelMagic(await client.GetByteArrayAsync("/api/v1/export/pricing.xlsx"));
            AssertPdfMagic(await client.GetByteArrayAsync("/api/v1/export/pricing.pdf"));
            AssertExcelMagic(await client.GetByteArrayAsync($"/api/v2/pricelists/diff/export.xlsx?baseCode=PL-2026-Q2&targetCode={listCode}"));
            AssertPdfMagic(await client.GetByteArrayAsync($"/api/v2/pricelists/diff/export.pdf?baseCode=PL-2026-Q2&targetCode={listCode}"));
        }
        finally
        {
            if (File.Exists(dbFile)) File.Delete(dbFile);
        }
    }
}
