using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using MiniPricing.Data;
using MiniPricing.Models;
using MiniPricing.Services;
using QuestPDF.Infrastructure;
using Serilog;

QuestPDF.Settings.License = LicenseType.Community;
JwtSecurityTokenHandler.DefaultMapInboundClaims = false;
AppContext.SetSwitch("Npgsql.EnableLegacyTimestampBehavior", true);
FleetObs.ConfigureLogger("minipricing");

var builder = WebApplication.CreateBuilder(args);
builder.Host.UseSerilog();
builder.WebHost.UseUrls($"http://0.0.0.0:{Environment.GetEnvironmentVariable("PORT") ?? "8080"}");

var conn = Environment.GetEnvironmentVariable("CONNECTION_STRING")
    ?? builder.Configuration.GetConnectionString("DefaultConnection") ?? "Data Source=minipricing.db";
builder.Services.AddDbContext<AppDbContext>(o =>
{
    if (DbUtil.IsPostgres(conn)) o.UseNpgsql(DbUtil.ToNpgsql(conn));
    else o.UseSqlite(conn);
});
builder.Services.AddScoped<ITenantContext, TenantContext>();
builder.Services.AddScoped<IPricingService, PricingService>();
builder.Services.AddSingleton<ExportService>();
builder.Services.AddHttpClient();
builder.Services.AddHttpClient("MiniSso", c => { c.Timeout = TimeSpan.FromSeconds(35); });

var ssoAuthority = Environment.GetEnvironmentVariable("SSO_AUTHORITY") ?? "https://minisso.onrender.com";
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o =>
{
    o.Authority = ssoAuthority;
    o.RequireHttpsMetadata = ssoAuthority.StartsWith("https");
    o.TokenValidationParameters = new TokenValidationParameters
    {
        ValidateIssuer = true, ValidIssuer = ssoAuthority,
        ValidateAudience = false, ValidateLifetime = true, NameClaimType = "name", RoleClaimType = "role"
    };
    o.Events = new JwtBearerEvents
    {
        OnMessageReceived = ctx =>
        {
            if (string.IsNullOrEmpty(ctx.Token) && ctx.Request.Cookies.TryGetValue("vc_access_token", out var c))
                ctx.Token = c;
            return Task.CompletedTask;
        }
    };
});
builder.Services.AddAuthorization();
builder.Services.Configure<ForwardedHeadersOptions>(o =>
{
    o.ForwardedHeaders = ForwardedHeaders.XForwardedProto | ForwardedHeaders.XForwardedHost;
    o.KnownNetworks.Clear();
    o.KnownProxies.Clear();
});
builder.Services.AddFleetObs();

var app = builder.Build();
app.UseForwardedHeaders();
using (var scope = app.Services.CreateScope())
    await Seeder.SeedAsync(scope.ServiceProvider.GetRequiredService<AppDbContext>());

app.UseFleetObs();
FleetObs.ReportLicense(ssoAuthority, "minipricing");
app.UseAuthentication();
app.UseAuthorization();

app.MapGet("/api/whoami", (ClaimsPrincipal u) => Results.Ok(new
{
    app = "minipricing",
    sub = u.FindFirst("sub")?.Value, name = u.Identity?.Name ?? u.FindFirst("name")?.Value,
    email = u.FindFirst("email")?.Value, tenant = u.FindFirst("tenant")?.Value,
    roles = u.FindAll("role").Select(c => c.Value)
})).RequireAuthorization();

// Đăng nhập Email + Mật khẩu qua MiniSSO (Password Grant server-side + cookie HttpOnly)
app.MapPost("/api/auth/login", async (LoginDto dto, IHttpClientFactory httpFactory, HttpContext ctx) =>
{
    var email = dto.Email?.Trim() ?? "";
    var password = dto.Password ?? "";
    if (string.IsNullOrWhiteSpace(email) || string.IsNullOrWhiteSpace(password))
        return Results.BadRequest(new { error = "Vui lòng nhập đầy đủ email và mật khẩu." });

    var clientSecret = Environment.GetEnvironmentVariable("SSO_CLIENT_SECRET") ?? "service-secret-demo";
    var baseAuthority = ssoAuthority.TrimEnd('/');
    var isLocalSso = baseAuthority.StartsWith("http://127.0.0.1", StringComparison.OrdinalIgnoreCase)
                  || baseAuthority.StartsWith("http://localhost", StringComparison.OrdinalIgnoreCase);

    var http = httpFactory.CreateClient("MiniSso");
    string? accessToken = null;
    HttpStatusCode? lastStatus = null;
    Exception? lastEx = null;

    for (var attempt = 0; attempt < 2; attempt++)
    {
        if (attempt > 0) await Task.Delay(2000);
        try
        {
            using var form = new FormUrlEncodedContent(new Dictionary<string, string>
            {
                ["grant_type"] = "password",
                ["username"] = email,
                ["password"] = password,
                ["client_id"] = "fleet-service",
                ["client_secret"] = clientSecret,
                ["scope"] = "openid profile email roles api"
            });
            using var resp = await http.PostAsync($"{baseAuthority}/oauth/token", form);
            lastStatus = resp.StatusCode;

            if (resp.StatusCode == HttpStatusCode.NotFound && isLocalSso)
            {
                var sub = Uri.EscapeDataString(email);
                var name = Uri.EscapeDataString(email.Split('@')[0]);
                var role = Uri.EscapeDataString(email.StartsWith("admin", StringComparison.OrdinalIgnoreCase) ? "Admin" : "Sales");
                var tok = (await http.GetStringAsync($"{baseAuthority}/token?sub={sub}&name={name}&role={role}&raw=1")).Trim();
                if (!string.IsNullOrWhiteSpace(tok)) { accessToken = tok; break; }
            }

            if (resp.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.Unauthorized)
                return Results.Json(new { error = "Sai email hoặc mật khẩu. Vui lòng kiểm tra lại." }, statusCode: 401);

            if ((int)resp.StatusCode >= 500) continue;

            if (!resp.IsSuccessStatusCode)
                return Results.Json(new { error = "Không thể xác thực tài khoản với MiniSSO." }, statusCode: 502);

            var body = await resp.Content.ReadAsStringAsync();
            using var doc = JsonDocument.Parse(body);
            if (doc.RootElement.TryGetProperty("access_token", out var atEl))
                accessToken = atEl.GetString();
            break;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            lastEx = ex;
        }
    }

    if (string.IsNullOrWhiteSpace(accessToken))
    {
        var msg = lastEx != null || (lastStatus.HasValue && (int)lastStatus >= 500)
            ? "Máy chủ xác thực MiniSSO đang khởi động hoặc tạm gián đoạn. Vui lòng thử lại sau giây lát."
            : "Không nhận được token hợp lệ từ MiniSSO.";
        return Results.Json(new { error = msg }, statusCode: 502);
    }

    ctx.Response.Cookies.Append("vc_access_token", accessToken, new CookieOptions
    {
        HttpOnly = true,
        SameSite = SameSiteMode.Lax,
        Secure = ctx.Request.IsHttps,
        Expires = DateTimeOffset.UtcNow.AddHours(8),
        Path = "/"
    });
    return Results.Ok(new { access_token = accessToken, token_type = "Bearer", email });
}).AllowAnonymous();

app.MapPost("/api/auth/logout", (HttpContext ctx) =>
{
    ctx.Response.Cookies.Delete("vc_access_token", new CookieOptions
    {
        HttpOnly = true,
        SameSite = SameSiteMode.Lax,
        Secure = ctx.Request.IsHttps,
        Path = "/"
    });
    return Results.Ok(new { ok = true });
}).AllowAnonymous();

app.MapGet("/api/auth/session", (HttpContext ctx) =>
{
    var u = ctx.User;
    if (u.Identity?.IsAuthenticated != true)
        return Results.Ok(new { authenticated = false });

    return Results.Ok(new
    {
        authenticated = true,
        name = u.Identity?.Name ?? u.FindFirst("name")?.Value ?? u.FindFirst("email")?.Value,
        email = u.FindFirst("email")?.Value,
        roles = u.FindAll("role").Concat(u.FindAll("roles")).Select(c => c.Value).Distinct().ToArray()
    });
}).AllowAnonymous();

app.Use(async (ctx, next) =>
{
    var key = ctx.Request.Headers["X-Api-Key"].FirstOrDefault();
    if (string.IsNullOrWhiteSpace(key)) ctx.Request.Cookies.TryGetValue(TenantContext.CookieName, out key);
    if (!string.IsNullOrWhiteSpace(key))
    {
        using var lookup = app.Services.CreateScope();
        var ldb = lookup.ServiceProvider.GetRequiredService<AppDbContext>();
        var org = await ldb.Orgs.FirstOrDefaultAsync(o => o.ApiKey == key);
        if (org != null) ctx.RequestServices.GetRequiredService<ITenantContext>().OrgId = org.Id;
    }
    await next();
});

app.UseDefaultFiles();
app.UseStaticFiles();
app.MapGet("/healthz", () => "ok");

// ===== Bảng giá =====
app.MapPost("/api/pricelists", async (CreateListDto dto, IPricingService svc) =>
{
    if (string.IsNullOrWhiteSpace(dto.Code)) return Results.BadRequest(new { error = "Cần Code." });
    try { return Results.Ok(await svc.CreateListAsync(dto)); }
    catch (InvalidOperationException ex) { return Results.Conflict(new { error = ex.Message }); }
}).RequireAuthorization();

app.MapGet("/api/pricelists", async (IPricingService svc) => Results.Ok(await svc.ListAsync())).RequireAuthorization();

app.MapPost("/api/pricelists/{code}/items", async (string code, SetPriceDto dto, IPricingService svc) =>
{
    if (string.IsNullOrWhiteSpace(dto.ItemCode)) return Results.BadRequest(new { error = "Cần ItemCode." });
    try
    {
        var r = await svc.SetPriceAsync(code, dto);
        return r is null ? Results.NotFound(new { code }) : Results.Ok(r);
    }
    catch (InvalidOperationException ex) { return Results.Conflict(new { error = ex.Message }); }
}).RequireAuthorization();

app.MapGet("/api/pricelists/{code}/items", async (string code, IPricingService svc) =>
{
    var r = await svc.ItemsAsync(code);
    return r is null ? Results.NotFound(new { code }) : Results.Ok(r);
}).RequireAuthorization();

app.MapPost("/api/pricelists/{code}/activate", async (string code, IPricingService svc) =>
{
    var r = await svc.ActivateAsync(code);
    return r is null ? Results.NotFound(new { code }) : Results.Ok(r);
}).RequireAuthorization();

// Tra giá hiệu lực — app fleet gọi để lấy đơn giá.
app.MapGet("/api/price", async (string item, IPricingService svc, string? tier, string? date) =>
    Results.Ok(await svc.ResolvePriceAsync(item, tier, date))).RequireAuthorization();

// Import bulk giá thật (Mst_CarPrice nguồn 2010.HTC) — upsert 1 PriceList theo Code + nhiều PriceItem theo ItemCode.
app.MapPost("/api/import/priceitems", async (ImportPriceDto dto, AppDbContext db, ITenantContext tenant) =>
{
    var rows = dto.Rows ?? new List<ImportPriceRowDto>();
    if (rows.Count == 0) return Results.BadRequest(new { error = "Rows rỗng." });
    var code = (dto.Code ?? "REAL-CARPRICE").Trim().ToUpperInvariant();
    var l = await db.PriceLists.FirstOrDefaultAsync(x => x.OrgId == tenant.OrgId && x.Code == code);
    if (l is null)
    {
        l = new PriceList { OrgId = tenant.OrgId, Code = code, Name = dto.Name ?? "Giá xe thật (Mst_CarPrice)", EffectiveFrom = dto.EffectiveFrom ?? DateTime.Now.AddYears(-1), Status = "Active" };
        db.PriceLists.Add(l);
        await db.SaveChangesAsync();
    }
    int added = 0, updated = 0;
    foreach (var r in rows)
    {
        if (string.IsNullOrWhiteSpace(r.ItemCode) || r.Price <= 0) continue;
        var item = r.ItemCode.Trim().ToUpperInvariant();
        var pi = await db.PriceItems.FirstOrDefaultAsync(x => x.OrgId == tenant.OrgId && x.PriceListId == l.Id && x.ItemCode == item && x.Tier == "Default");
        if (pi is null) { db.PriceItems.Add(new PriceItem { OrgId = tenant.OrgId, PriceListId = l.Id, ItemCode = item, Tier = "Default", Price = r.Price }); added++; }
        else { pi.Price = r.Price; updated++; }
    }
    await db.SaveChangesAsync();
    return Results.Ok(new { list = l.Code, added, updated });
}).RequireAuthorization();

app.MapPost("/api/orgs/register", async (RegisterOrgDto dto, AppDbContext db) =>
{
    if (string.IsNullOrWhiteSpace(dto.Name)) return Results.BadRequest(new { error = "Cần Name." });
    var org = new Org { Name = dto.Name.Trim(), ApiKey = "prc_" + Guid.NewGuid().ToString("N") };
    db.Orgs.Add(org); await db.SaveChangesAsync();
    return Results.Ok(new { orgId = org.Id, apiKey = org.ApiKey });
});

// ===== SPA Workflow Endpoints =====
app.MapGet("/api/spa/dashboard", async (IPricingService svc) => Results.Ok(await svc.DashboardAsync())).RequireAuthorization();
app.MapGet("/api/spa/pricelists", async (IPricingService svc) => Results.Ok(await svc.ListAsync())).RequireAuthorization();

app.MapPost("/api/spa/pricelists", async (CreateListDto dto, IPricingService svc) =>
{
    try { return Results.Ok(await svc.CreateListAsync(dto)); }
    catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
}).RequireAuthorization();

app.MapGet("/api/spa/pricelists/{code}/items", async (string code, IPricingService svc) =>
{
    var r = await svc.ItemsAsync(code);
    return r is null ? Results.NotFound(new { error = $"Không tìm thấy bảng giá {code}." }) : Results.Ok(r);
}).RequireAuthorization();

app.MapPost("/api/spa/pricelists/{code}/items", async (string code, SetPriceDto dto, IPricingService svc) =>
{
    if (string.IsNullOrWhiteSpace(dto.ItemCode)) return Results.BadRequest(new { error = "Cần mã hàng hóa." });
    try
    {
        var r = await svc.SetPriceAsync(code, dto);
        return r is null ? Results.NotFound(new { error = $"Không tìm thấy bảng giá {code}." }) : Results.Ok(r);
    }
    catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
}).RequireAuthorization();

app.MapDelete("/api/spa/pricelists/{code}/items/{itemCode}/{tier}", async (string code, string itemCode, string tier, IPricingService svc) =>
{
    try
    {
        var ok = await svc.DeleteItemAsync(code, itemCode, tier);
        return ok ? Results.Ok(new { ok = true }) : Results.NotFound(new { error = "Không tìm thấy dòng giá." });
    }
    catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
}).RequireAuthorization();

app.MapPost("/api/spa/pricelists/{code}/activate", async (string code, IPricingService svc) =>
{
    var r = await svc.ActivateAsync(code);
    return r is null ? Results.NotFound(new { error = $"Không tìm thấy bảng giá {code}." }) : Results.Ok(r);
}).RequireAuthorization();

app.MapPost("/api/spa/pricelists/{code}/clone", async (string code, CloneListDto dto, IPricingService svc) =>
{
    try
    {
        var r = await svc.CloneToDraftAsync(code, dto);
        return r is null ? Results.NotFound(new { error = $"Không tìm thấy bảng giá {code}." }) : Results.Ok(r);
    }
    catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
}).RequireAuthorization();

app.MapGet("/api/spa/price", async (string item, IPricingService svc, string? tier, string? date) =>
    Results.Ok(await svc.ResolvePriceAsync(item, tier, date))).RequireAuthorization();

// ===== Xuất Excel (.xlsx) & PDF (.pdf) =====

app.MapGet("/api/v1/export/pricing.xlsx", async (AppDbContext db, ITenantContext tc, ExportService exp) =>
{
    var bytes = await exp.BuildPricingExcelAsync(db, tc.OrgId);
    return Results.File(
        bytes,
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        $"minipricing-bieu-gia-2026-{DateTime.Now:yyyyMMdd}.xlsx");
}).RequireAuthorization();

app.MapGet("/api/v1/export/pricing.pdf", async (AppDbContext db, ITenantContext tc, ExportService exp) =>
{
    var bytes = await exp.BuildPricingPdfAsync(db, tc.OrgId);
    return Results.File(
        bytes,
        "application/pdf",
        $"minipricing-bang-gia-chinh-sach-2026-{DateTime.Now:yyyyMMdd}.pdf");
}).RequireAuthorization();

app.Run();

record LoginDto(string? Email, string? Password);
record RegisterOrgDto(string Name);
record ImportPriceRowDto(string? ItemCode, decimal Price);
record ImportPriceDto(string? Code, string? Name, DateTime? EffectiveFrom, List<ImportPriceRowDto>? Rows);

public partial class Program { }
