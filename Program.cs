using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using MiniPricing.Data;
using MiniPricing.Endpoints;
using MiniPricing.Models;
using MiniPricing.Services;
using Serilog;
using VinaCore.Core;
using VinaCore.Core.Copilot;

ExportService.EnsureFontResolver();
JwtSecurityTokenHandler.DefaultMapInboundClaims = false;
AppContext.SetSwitch("Npgsql.EnableLegacyTimestampBehavior", true);
FleetObs.ConfigureLogger("minipricing");

var builder = WebApplication.CreateBuilder(args);
builder.Host.UseSerilog();
builder.WebHost.UseUrls($"http://0.0.0.0:{Environment.GetEnvironmentVariable("PORT") ?? "8080"}");

builder.Services.AddDbContext<AppDbContext>((sp, o) =>
{
    var cfg = sp.GetRequiredService<IConfiguration>();
    var conn = Environment.GetEnvironmentVariable("CONNECTION_STRING")
        ?? cfg.GetConnectionString("DefaultConnection") ?? "Data Source=minipricing.db";
    if (DbUtil.IsPostgres(conn)) o.UseNpgsql(DbUtil.ToNpgsql(conn));
    else
    {
        var sb = new Microsoft.Data.Sqlite.SqliteConnectionStringBuilder(conn) { Pooling = false };
        o.UseSqlite(sb.ToString());
    }
});
builder.Services.AddScoped<ITenantContext, TenantContext>();
builder.Services.AddScoped<IPricingService, PricingService>();
builder.Services.AddScoped<MasterAndBiService>();
builder.Services.AddSingleton<ExportService>();
builder.Services.AddHostedService<SeedHostedService>();
builder.Services.AddHostedService<PriceScheduleWorker>();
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
builder.Services.AddVinaCorePlatform(opts =>
{
    opts.ConnectionString = Environment.GetEnvironmentVariable("CONNECTION_STRING")
        ?? builder.Configuration.GetConnectionString("DefaultConnection") ?? "Data Source=minipricing.db";
    opts.SystemCode = "MiniPricing";
    opts.GeminiModel = Environment.GetEnvironmentVariable("GEMINI_MODEL") ?? VinaGeminiOpenAiClient.DefaultGeminiModel;
    opts.Persona = new VinaCopilotPersona(
        BotName: "PricingCopilot",
        SystemCode: "MiniPricing",
        RoleTitle: "Pricing Analyst · Sales Manager · Admin",
        WelcomeMessage: "Xin chào! Tôi là PricingCopilot (Gemini 3.5 Flash AI) — trợ lý Quản trị Giá & Bảo vệ Biên theo luồng 7 bước. Tôi hỗ trợ tra cứu giá SKU đa kênh, mô phỏng thác biên & hòa vốn, kiểm tra cảnh báo đối thủ phá giá và tạo đề nghị Deal Desk (qua Thẻ Xác Nhận).",
        SuggestedPrompts:
        [
            "Tra giá SKU DEN-MAN-HINH-PRO trên kênh TIKTOK",
            "Mô phỏng biên lợi nhuận và điểm hòa vốn DEN-MAN-HINH-PRO kênh TIKTOK",
            "Danh sách cảnh báo đối thủ bán phá giá dưới giá sàn",
            "Tạo phiếu ngoại lệ Deal Desk cho QUA-TANG-B2B-SET giá 390.000đ"
        ],
        SystemInstruction: "Bạn là PricingCopilot vận hành trên Gemini 3.5 Flash. Luôn kiểm tra Margin Guardrail và yêu cầu Thẻ Xác Nhận trước khi ghi phiếu Deal Desk vào DB.");
    opts.ResolveActor = http =>
    {
        var actor = VinaCopilotEndpoints.DefaultResolveActor(http, null);
        var claimTenant = http.User.FindFirst("tenant")?.Value;
        var resolvedTenant = Guid.TryParse(claimTenant, out var ctid) && ctid != Guid.Empty
            ? ctid
            : http.RequestServices.GetService<ITenantContext>()?.OrgId ?? TenantContext.DefaultOrgId;
        return string.IsNullOrWhiteSpace(actor.TenantId)
            ? actor with { TenantId = resolvedTenant.ToString() }
            : actor;
    };
});
builder.Services.AddSingleton<IVinaCopilotTool, LookupSkuPriceByChannelTierTool>();
builder.Services.AddSingleton<IVinaCopilotTool, SimulateMarginAndBreakevenTool>();
builder.Services.AddSingleton<IVinaCopilotTool, ListCompetitorDumpingAlertsTool>();
builder.Services.AddSingleton<IVinaCopilotTool, CreateDealDeskOverrideDraftTool>();

var app = builder.Build();
var resolvedConn = Environment.GetEnvironmentVariable("CONNECTION_STRING")
    ?? app.Configuration.GetConnectionString("DefaultConnection") ?? "Data Source=minipricing.db";
app.Services.GetRequiredService<VinaCoreOptions>().ConnectionString = resolvedConn;
app.UseForwardedHeaders();
app.UseFleetObs();
FleetObs.ReportLicense(ssoAuthority, "minipricing");
app.UseAuthentication();
app.UseAuthorization();

// Non-blocking startup: /healthz and static assets never block on DB seeding; API requests await background seed readiness.
app.Use(async (ctx, next) =>
{
    if (ctx.Request.Path.StartsWithSegments("/api")
        && !ctx.Request.Path.StartsWithSegments("/api/auth/login")
        && !ctx.Request.Path.StartsWithSegments("/api/auth/logout")
        && !ctx.Request.Path.StartsWithSegments("/api/auth/config"))
    {
        await SeedingCoordinator.WaitUntilSeededAsync(app.Services);
    }
    await next();
});

// Tenant isolation middleware: JWT tenant claim takes precedence; X-Api-Key only allowed for unauthenticated M2M or Admin.
app.Use(async (ctx, next) =>
{
    var tenantCtx = ctx.RequestServices.GetRequiredService<ITenantContext>();
    var user = ctx.User;
    if (user.Identity?.IsAuthenticated == true)
    {
        var tenantClaim = user.FindFirst("tenant")?.Value;
        if (Guid.TryParse(tenantClaim, out var claimOrgId))
        {
            tenantCtx.OrgId = claimOrgId;
        }
        var isAdmin = user.FindAll("role").Concat(user.FindAll("roles"))
            .Any(c => c.Value.Equals("Admin", StringComparison.OrdinalIgnoreCase)
                   || c.Value.Equals("SystemAdmin", StringComparison.OrdinalIgnoreCase)
                   || c.Value.Equals("PricingAdmin", StringComparison.OrdinalIgnoreCase));
        if (isAdmin)
        {
            var key = ctx.Request.Headers["X-Api-Key"].FirstOrDefault();
            if (!string.IsNullOrWhiteSpace(key))
            {
                using var lookup = app.Services.CreateScope();
                var ldb = lookup.ServiceProvider.GetRequiredService<AppDbContext>();
                var org = await ldb.Orgs.FirstOrDefaultAsync(o => o.ApiKey == key);
                if (org != null) tenantCtx.OrgId = org.Id;
            }
        }
    }
    else
    {
        var key = ctx.Request.Headers["X-Api-Key"].FirstOrDefault();
        if (string.IsNullOrWhiteSpace(key)) ctx.Request.Cookies.TryGetValue(TenantContext.CookieName, out key);
        if (!string.IsNullOrWhiteSpace(key))
        {
            using var lookup = app.Services.CreateScope();
            var ldb = lookup.ServiceProvider.GetRequiredService<AppDbContext>();
            var org = await ldb.Orgs.FirstOrDefaultAsync(o => o.ApiKey == key);
            if (org != null) tenantCtx.OrgId = org.Id;
        }
    }
    await next();
});

app.UseDefaultFiles();
app.UseStaticFiles();
app.MapGet("/healthz", () => "ok").AllowAnonymous();

app.MapGet("/api/whoami", (ClaimsPrincipal u) => Results.Ok(new
{
    app = "minipricing",
    sub = u.FindFirst("sub")?.Value,
    name = u.Identity?.Name ?? u.FindFirst("name")?.Value,
    email = u.FindFirst("email")?.Value,
    tenant = u.FindFirst("tenant")?.Value,
    roles = u.FindAll("role").Concat(u.FindAll("roles")).Select(c => c.Value).Distinct()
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

static string GetActor(ClaimsPrincipal u) =>
    u.FindFirst("email")?.Value ?? u.Identity?.Name ?? u.FindFirst("name")?.Value ?? "user";

// ===== Bảng giá Core API =====
app.MapPost("/api/pricelists", async (CreateListDto dto, IPricingService svc, ClaimsPrincipal u) =>
{
    if (string.IsNullOrWhiteSpace(dto.Code)) return Results.BadRequest(new { error = "Cần Code." });
    try { return Results.Ok(await svc.CreateListAsync(dto, GetActor(u))); }
    catch (InvalidOperationException ex) { return Results.Conflict(new { error = ex.Message }); }
}).RequireAuthorization();

app.MapGet("/api/pricelists", async (IPricingService svc) => Results.Ok(await svc.ListAsync())).RequireAuthorization();

app.MapPost("/api/pricelists/{code}/items", async (string code, SetPriceDto dto, IPricingService svc, ClaimsPrincipal u) =>
{
    if (string.IsNullOrWhiteSpace(dto.ItemCode)) return Results.BadRequest(new { error = "Cần ItemCode." });
    try
    {
        var r = await svc.SetPriceAsync(code, dto, GetActor(u));
        return r is null ? Results.NotFound(new { code }) : Results.Ok(r);
    }
    catch (InvalidOperationException ex) { return Results.Conflict(new { error = ex.Message }); }
}).RequireAuthorization();

app.MapGet("/api/pricelists/{code}/items", async (string code, IPricingService svc) =>
{
    var r = await svc.ItemsAsync(code);
    return r is null ? Results.NotFound(new { code }) : Results.Ok(r);
}).RequireAuthorization();

app.MapPost("/api/pricelists/{code}/activate", async (string code, IPricingService svc, ClaimsPrincipal u) =>
{
    try
    {
        var r = await svc.ActivateAsync(code, GetActor(u));
        return r is null ? Results.NotFound(new { code }) : Results.Ok(r);
    }
    catch (GuardrailBlockedException ex) { return Results.UnprocessableEntity(new { error = ex.Message, details = ex.Details }); }
    catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
}).RequireAuthorization();

// Tra giá hiệu lực — app fleet gọi để lấy đơn giá (tự động khớp MOQ & VAT).
app.MapGet("/api/price", async (string item, IPricingService svc, string? tier, string? date, int? qty, string? channel) =>
    Results.Ok(await svc.ResolvePriceAsync(item, tier, date, qty ?? 1, channel))).RequireAuthorization();

// Import bulk giá thật — chỉ cho phép import vào bảng giá Draft (chống ghi đè Active/Expired).
app.MapPost("/api/import/priceitems", async (ImportPriceDto dto, AppDbContext db, ITenantContext tenant, ClaimsPrincipal u) =>
{
    var rows = dto.Rows ?? new List<ImportPriceRowDto>();
    if (rows.Count == 0) return Results.BadRequest(new { error = "Rows rỗng." });
    var code = (dto.Code ?? $"IMPORT-{DateTime.UtcNow:yyyyMMdd}").Trim().ToUpperInvariant();
    var l = await db.PriceLists.FirstOrDefaultAsync(x => x.OrgId == tenant.OrgId && x.Code == code);
    if (l != null && l.Status != "Draft")
        return Results.Conflict(new { error = $"Bảng giá {l.Code} đang ở trạng thái {l.Status}, chỉ được import vào bảng Draft." });

    if (l is null)
    {
        l = new PriceList
        {
            OrgId = tenant.OrgId,
            Code = code,
            Name = dto.Name ?? "Bảng giá Import (Draft)",
            EffectiveFrom = dto.EffectiveFrom ?? DateTime.Today,
            Status = "Draft",
            CreatedBy = GetActor(u)
        };
        db.PriceLists.Add(l);
        await db.SaveChangesAsync();
    }

    int added = 0, updated = 0;
    foreach (var r in rows)
    {
        if (string.IsNullOrWhiteSpace(r.ItemCode) || r.Price <= 0) continue;
        var item = r.ItemCode.Trim().ToUpperInvariant();
        var tier = string.IsNullOrWhiteSpace(r.Tier) ? "Default" : r.Tier.Trim();
        var pi = await db.PriceItems.FirstOrDefaultAsync(x => x.OrgId == tenant.OrgId && x.PriceListId == l.Id && x.ItemCode == item && x.Tier == tier);
        if (pi is null)
        {
            db.PriceItems.Add(new PriceItem { OrgId = tenant.OrgId, PriceListId = l.Id, ItemCode = item, Tier = tier, Price = r.Price, ListPrice = r.Price });
            added++;
        }
        else
        {
            pi.Price = r.Price;
            updated++;
        }
    }
    await db.SaveChangesAsync();
    return Results.Ok(new { list = l.Code, status = l.Status, added, updated });
}).RequireAuthorization();

// URGENT SECURITY FIX: RequireAuthorization + Admin-only guard on /api/orgs/register
app.MapPost("/api/orgs/register", async (RegisterOrgDto dto, AppDbContext db, ClaimsPrincipal u) =>
{
    var roles = u.FindAll("role").Concat(u.FindAll("roles")).Select(c => c.Value).ToList();
    var isAdmin = roles.Any(r => r.Equals("Admin", StringComparison.OrdinalIgnoreCase)
        || r.Equals("SystemAdmin", StringComparison.OrdinalIgnoreCase)
        || r.Equals("PricingAdmin", StringComparison.OrdinalIgnoreCase));
    if (!isAdmin)
        return Results.Json(new { error = "Chỉ Quản trị viên hệ thống (Admin) mới được phép đăng ký Tổ chức mới." }, statusCode: 403);

    if (string.IsNullOrWhiteSpace(dto.Name)) return Results.BadRequest(new { error = "Cần Name." });
    var org = new Org { Name = dto.Name.Trim(), ApiKey = "prc_" + Guid.NewGuid().ToString("N"), PlanTier = dto.PlanTier ?? "Enterprise", IsActive = true };
    db.Orgs.Add(org);
    await db.SaveChangesAsync();
    return Results.Ok(new { orgId = org.Id, org.Name, apiKey = org.ApiKey, org.PlanTier });
}).RequireAuthorization();

// ===== SPA Workflow Endpoints =====
app.MapGet("/api/spa/dashboard", async (IPricingService svc) => Results.Ok(await svc.DashboardAsync())).RequireAuthorization();
app.MapGet("/api/spa/pricelists", async (IPricingService svc) => Results.Ok(await svc.ListAsync())).RequireAuthorization();

app.MapPost("/api/spa/pricelists", async (CreateListDto dto, IPricingService svc, ClaimsPrincipal u) =>
{
    try { return Results.Ok(await svc.CreateListAsync(dto, GetActor(u))); }
    catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
}).RequireAuthorization();

app.MapGet("/api/spa/pricelists/{code}/items", async (string code, IPricingService svc) =>
{
    var r = await svc.ItemsAsync(code);
    return r is null ? Results.NotFound(new { error = $"Không tìm thấy bảng giá {code}." }) : Results.Ok(r);
}).RequireAuthorization();

app.MapPost("/api/spa/pricelists/{code}/items", async (string code, SetPriceDto dto, IPricingService svc, ClaimsPrincipal u) =>
{
    if (string.IsNullOrWhiteSpace(dto.ItemCode)) return Results.BadRequest(new { error = "Cần mã hàng hóa." });
    try
    {
        var r = await svc.SetPriceAsync(code, dto, GetActor(u));
        return r is null ? Results.NotFound(new { error = $"Không tìm thấy bảng giá {code}." }) : Results.Ok(r);
    }
    catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
}).RequireAuthorization();

app.MapDelete("/api/spa/pricelists/{code}/items/{itemCode}/{tier}", async (string code, string itemCode, string tier, string? uomCode, int? minQty, IPricingService svc, ClaimsPrincipal u) =>
{
    try
    {
        var ok = await svc.DeleteItemAsync(code, itemCode, tier, uomCode, minQty, GetActor(u));
        return ok ? Results.Ok(new { ok = true }) : Results.NotFound(new { error = "Không tìm thấy dòng giá." });
    }
    catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
}).RequireAuthorization();

app.MapPost("/api/spa/pricelists/{code}/activate", async (string code, IPricingService svc, ClaimsPrincipal u) =>
{
    try
    {
        var r = await svc.ActivateAsync(code, GetActor(u));
        return r is null ? Results.NotFound(new { error = $"Không tìm thấy bảng giá {code}." }) : Results.Ok(r);
    }
    catch (GuardrailBlockedException ex) { return Results.UnprocessableEntity(new { error = ex.Message, details = ex.Details }); }
    catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
}).RequireAuthorization();

app.MapPost("/api/spa/pricelists/{code}/clone", async (string code, CloneListDto dto, IPricingService svc, ClaimsPrincipal u) =>
{
    try
    {
        var r = await svc.CloneToDraftAsync(code, dto, GetActor(u));
        return r is null ? Results.NotFound(new { error = $"Không tìm thấy bảng giá {code}." }) : Results.Ok(r);
    }
    catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
}).RequireAuthorization();

app.MapGet("/api/spa/price", async (string item, IPricingService svc, string? tier, string? date, int? qty, string? channel) =>
    Results.Ok(await svc.ResolvePriceAsync(item, tier, date, qty ?? 1, channel))).RequireAuthorization();

// ===== Xuất Excel (.xlsx) & PDF (.pdf) =====
app.MapGet("/api/v1/export/pricing.xlsx", async (string? scope, AppDbContext db, ITenantContext tc, ExportService exp) =>
{
    var bytes = await exp.BuildPricingExcelAsync(db, tc.OrgId, scope);
    return Results.File(
        bytes,
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        $"minipricing-bieu-gia-2026-{DateTime.Now:yyyyMMdd}.xlsx");
}).RequireAuthorization();

app.MapGet("/api/v1/export/pricing.pdf", async (string? scope, AppDbContext db, ITenantContext tc, ExportService exp) =>
{
    var bytes = await exp.BuildPricingPdfAsync(db, tc.OrgId, scope);
    return Results.File(
        bytes,
        "application/pdf",
        $"minipricing-bang-gia-chinh-sach-2026-{DateTime.Now:yyyyMMdd}.pdf");
}).RequireAuthorization();

// V2 Master, BI & Wave 2-3 Enterprise Endpoints
app.MapMasterAndBiEndpoints();
app.MapWave23Endpoints();
app.UseVinaCorePlatform();

// React SPA Client-Side Routing fallback
app.MapFallbackToFile("index.html");

app.Run();

record LoginDto(string? Email, string? Password);
record RegisterOrgDto(string Name, string? PlanTier = "Enterprise");
record ImportPriceRowDto(string? ItemCode, decimal Price, string? Tier = "Default");
record ImportPriceDto(string? Code, string? Name, DateTime? EffectiveFrom, List<ImportPriceRowDto>? Rows);

public partial class Program { }
