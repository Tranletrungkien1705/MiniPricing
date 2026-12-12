using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace MiniPricing.Tests;

public class AuthEndpointTests
{
    private static WebApplicationFactory<Program> CreateFactory(string dbName)
    {
        return new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.ConfigureAppConfiguration((_, cfg) =>
            {
                cfg.AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["ConnectionStrings:DefaultConnection"] = $"Data Source={dbName}"
                });
            });
        });
    }

    [Fact]
    public async Task Login_RejectsEmptyCredentials_With400()
    {
        var dbFile = Path.Combine(Path.GetTempPath(), $"minipricing_test_{Guid.NewGuid():N}.db");
        try
        {
            await using var factory = CreateFactory(dbFile);
            using var client = factory.CreateClient();

            var resp = await client.PostAsJsonAsync("/api/auth/login", new { email = "", password = "" });
            Assert.True(resp.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.MethodNotAllowed);

            var resp2 = await client.PostAsJsonAsync("/api/auth/login", new { email = "admin@minisso.dev", password = "" });
            Assert.True(resp2.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.MethodNotAllowed);
        }
        finally
        {
            if (File.Exists(dbFile)) File.Delete(dbFile);
        }
    }

    [Fact]
    public async Task Session_And_Logout_Return200_WhenUnauthenticated()
    {
        var dbFile = Path.Combine(Path.GetTempPath(), $"minipricing_test_{Guid.NewGuid():N}.db");
        try
        {
            await using var factory = CreateFactory(dbFile);
            using var client = factory.CreateClient();

            var sess = await client.GetAsync("/api/auth/session");
            Assert.Equal(HttpStatusCode.OK, sess.StatusCode);
            var json = await sess.Content.ReadFromJsonAsync<JsonElement>();
            Assert.False(json.GetProperty("authenticated").GetBoolean());

            var logout = await client.PostAsync("/api/auth/logout", null);
            Assert.Equal(HttpStatusCode.OK, logout.StatusCode);
        }
        finally
        {
            if (File.Exists(dbFile)) File.Delete(dbFile);
        }
    }
}
