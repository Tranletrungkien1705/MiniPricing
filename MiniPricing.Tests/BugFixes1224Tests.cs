using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using MiniPricing.Data;
using MiniPricing.Services;
using Xunit;

// Test dùng chung đổi ASPNETCORE_ENVIRONMENT của cả tiến trình nên không chạy song song.
[assembly: CollectionBehavior(DisableTestParallelization = true)]

namespace MiniPricing.Tests;

public class BugFixes1224Tests
{
    private sealed class AdminAuth(IOptionsMonitor<AuthenticationSchemeOptions> o, ILoggerFactory l, UrlEncoder e) : AuthenticationHandler<AuthenticationSchemeOptions>(o, l, e)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var id = new ClaimsIdentity([new Claim("sub", "admin"), new Claim("role", "Admin"), new Claim(ClaimTypes.Role, "Admin")], "Test");
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(id), "Test")));
        }
    }

    [Fact]
    public async Task EmptyRequests_AreRejected_And_BodyCannotChooseTenant()
    {
        var file = Path.Combine(Path.GetTempPath(), $"minipricing_fix_{Guid.NewGuid():N}.db");
        try
        {
            await using var app = new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
            {
                b.ConfigureAppConfiguration((_, c) => c.AddInMemoryCollection(new Dictionary<string, string?> { ["ConnectionStrings:DefaultConnection"] = $"Data Source={file}" }));
                b.ConfigureTestServices(s => s.AddAuthentication(o => { o.DefaultAuthenticateScheme = "Test"; o.DefaultChallengeScheme = "Test"; }).AddScheme<AuthenticationSchemeOptions, AdminAuth>("Test", _ => { }));
            });
            using var http = app.CreateClient();

            foreach (var url in new[] { "/api/v2/repricing/rules", "/api/v2/repricing/outbox", "/api/v2/simulator/scenarios", "/api/spa/price-changes", "/api/spa/dashboard" })
                Assert.True((await http.GetAsync(url)).IsSuccessStatusCode, url);

            long rival; string code;
            using (var scope = app.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                rival = await db.CompetitorPrices.Select(x => x.Id).FirstAsync();
                code = await db.PriceLists.Select(x => x.Code).FirstAsync();
            }
            foreach (var url in new[] { "/api/spa/pricelists", $"/api/spa/pricelists/{code}/clone", $"/api/v2/competitors/{rival}/resolve", "/api/v2/simulator/elasticity", "/api/v2/repricing/rules" })
                Assert.Equal((url, HttpStatusCode.BadRequest), (url, (await http.PostAsJsonAsync(url, new { })).StatusCode));

            var other = Guid.NewGuid();
            var saved = await http.PostAsJsonAsync("/api/v2/repricing/rules", new { orgId = other, ruleCode = "ZZTEST", ruleName = "Thử", targetChannelCode = "SHOPEE" });
            Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
            using (var scope = app.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                Assert.False(await db.DynamicPricingRules.AnyAsync(x => x.OrgId == other));
                Assert.True(await db.DynamicPricingRules.AnyAsync(x => x.RuleCode == "ZZTEST" && x.OrgId == TenantContext.DefaultOrgId));
            }
        }
        finally { Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools(); if (File.Exists(file)) File.Delete(file); }
    }
}
