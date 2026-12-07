using System.Net;
using System.Security.Claims;
using System.Text;
using System.Text.Encodings.Web;
using ClosedXML.Excel;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Xunit;

namespace MiniPricing.Tests;

public class ExportTests
{
    private sealed class TestAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var claims = new[]
            {
                new Claim("sub", "test-user"),
                new Claim("name", "Test User"),
                new Claim("role", "Admin")
            };
            var identity = new ClaimsIdentity(claims, "Test");
            var principal = new ClaimsPrincipal(identity);
            var ticket = new AuthenticationTicket(principal, "Test");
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
                    }).AddScheme<AuthenticationSchemeOptions, TestAuthHandler>("Test", _ => { });
                });
            }
        });
    }

    [Fact]
    public async Task ExportEndpoints_RequireAuthorization_WhenUnauthenticated()
    {
        var dbFile = Path.Combine(Path.GetTempPath(), $"minipricing_exp_unauth_{Guid.NewGuid():N}.db");
        try
        {
            await using var factory = CreateFactory(dbFile, withTestAuth: false);
            using var client = factory.CreateClient();

            Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/v1/export/pricing.xlsx")).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/v1/export/pricing.pdf")).StatusCode);
        }
        finally
        {
            if (File.Exists(dbFile)) File.Delete(dbFile);
        }
    }

    [Fact]
    public async Task ExportPricingExcel_ReturnsValidWorkbookWithAllPolicySheets()
    {
        var dbFile = Path.Combine(Path.GetTempPath(), $"minipricing_exp_xlsx_{Guid.NewGuid():N}.db");
        try
        {
            await using var factory = CreateFactory(dbFile, withTestAuth: true);
            using var client = factory.CreateClient();

            var resp = await client.GetAsync("/api/v1/export/pricing.xlsx");
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);

            var bytes = await resp.Content.ReadAsByteArrayAsync();
            Assert.True(bytes.Length > 4);
            Assert.Equal((byte)'P', bytes[0]);
            Assert.Equal((byte)'K', bytes[1]);
            Assert.Equal(0x03, bytes[2]);
            Assert.Equal(0x04, bytes[3]);

            using var ms = new MemoryStream(bytes);
            using var wb = new XLWorkbook(ms);
            Assert.True(wb.Worksheets.Contains("BieuGiaNiemYet"));
            Assert.True(wb.Worksheets.Contains("ChietKhauBacThang"));
            Assert.True(wb.Worksheets.Contains("ChinhSachDaiLy"));

            var ws = wb.Worksheet("BieuGiaNiemYet");
            Assert.True((ws.LastRowUsed()?.RowNumber() ?? 0) >= 20);
            Assert.Equal(XLColor.FromHtml("#0F766E"), ws.Cell(1, 1).Style.Fill.BackgroundColor);
        }
        finally
        {
            if (File.Exists(dbFile)) File.Delete(dbFile);
        }
    }

    [Fact]
    public async Task ExportPricingPdf_ReturnsValidPdfDocument()
    {
        var dbFile = Path.Combine(Path.GetTempPath(), $"minipricing_exp_pdf_{Guid.NewGuid():N}.db");
        try
        {
            await using var factory = CreateFactory(dbFile, withTestAuth: true);
            using var client = factory.CreateClient();

            var resp = await client.GetAsync("/api/v1/export/pricing.pdf");
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);

            var bytes = await resp.Content.ReadAsByteArrayAsync();
            Assert.StartsWith("%PDF-", Encoding.ASCII.GetString(bytes, 0, Math.Min(8, bytes.Length)));
        }
        finally
        {
            if (File.Exists(dbFile)) File.Delete(dbFile);
        }
    }
}
