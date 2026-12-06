using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using MiniPricing.Data;
using MiniPricing.Models;
using MiniPricing.Services;
using Serilog;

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
});
builder.Services.AddAuthorization();
builder.Services.AddFleetObs();

var app = builder.Build();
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

// Same-origin helper cho giao diện khi chạy kiểm thử SSO cục bộ (http://127.0.0.1 / localhost)
app.MapGet("/api/auth/sso-token", async (string? sub, string? name, string? role) =>
{
    if (!ssoAuthority.StartsWith("http://127.0.0.1", StringComparison.OrdinalIgnoreCase)
        && !ssoAuthority.StartsWith("http://localhost", StringComparison.OrdinalIgnoreCase))
        return Results.NotFound(new { error = "Chỉ hỗ trợ SSO cục bộ." });
    try
    {
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(3) };
        var uSub = Uri.EscapeDataString(string.IsNullOrWhiteSpace(sub) ? "kien" : sub.Trim());
        var uName = Uri.EscapeDataString(string.IsNullOrWhiteSpace(name) ? "Kien" : name.Trim());
        var uRole = Uri.EscapeDataString(string.IsNullOrWhiteSpace(role) ? "admin" : role.Trim());
        var tok = (await http.GetStringAsync($"{ssoAuthority.TrimEnd('/')}/token?sub={uSub}&name={uName}&role={uRole}&raw=1")).Trim();
        if (string.IsNullOrWhiteSpace(tok)) return Results.Problem("SSO trả về token rỗng.");
        return Results.Ok(new { access_token = tok, token_type = "Bearer", authority = ssoAuthority });
    }
    catch (Exception ex)
    {
        return Results.Json(new { error = $"Không kết nối được SSO ({ssoAuthority}): {ex.Message}" }, statusCode: 502);
    }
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

app.Run();

record RegisterOrgDto(string Name);
record ImportPriceRowDto(string? ItemCode, decimal Price);
record ImportPriceDto(string? Code, string? Name, DateTime? EffectiveFrom, List<ImportPriceRowDto>? Rows);
