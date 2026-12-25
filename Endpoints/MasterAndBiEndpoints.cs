using System.Security.Claims;
using MiniPricing.Data;
using MiniPricing.Models;
using MiniPricing.Services;

namespace MiniPricing.Endpoints;

public static class MasterAndBiEndpoints
{
    public static void MapMasterAndBiEndpoints(this WebApplication app)
    {
        static string Actor(ClaimsPrincipal u) =>
            u.FindFirst("email")?.Value ?? u.Identity?.Name ?? u.FindFirst("name")?.Value ?? "user";

        static string[] Roles(ClaimsPrincipal u) =>
            u.FindAll("role").Concat(u.FindAll("roles")).Select(c => c.Value).Distinct().ToArray();

        // ===== Price List State Machine V2 =====
        app.MapPost("/api/v2/pricelists/{code}/simulate", async (string code, IPricingService svc, ClaimsPrincipal u) =>
        {
            try
            {
                var r = await svc.SimulatePriceListAsync(code, Actor(u));
                return r is null ? Results.NotFound(new { error = $"Không tìm thấy bảng giá {code}." }) : Results.Ok(r);
            }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();

        app.MapPost("/api/v2/pricelists/{code}/submit", async (string code, IPricingService svc, ClaimsPrincipal u) =>
        {
            try
            {
                var r = await svc.SubmitForApprovalAsync(code, Actor(u));
                return r is null ? Results.NotFound(new { error = $"Không tìm thấy bảng giá {code}." }) : Results.Ok(r);
            }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();

        app.MapPost("/api/v2/pricelists/{code}/approve", async (string code, ApproveDto? dto, IPricingService svc, ClaimsPrincipal u) =>
        {
            try
            {
                var r = await svc.ApprovePriceListAsync(code, Actor(u), Roles(u), dto?.ActivateNow ?? true, dto?.Note);
                return r is null ? Results.NotFound(new { error = $"Không tìm thấy bảng giá {code}." }) : Results.Ok(r);
            }
            catch (GuardrailBlockedException ex) { return Results.UnprocessableEntity(new { error = ex.Message, details = ex.Details }); }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();

        app.MapPost("/api/v2/pricelists/{code}/reject", async (string code, ReasonDto? dto, IPricingService svc, ClaimsPrincipal u) =>
        {
            try
            {
                var r = await svc.RejectPriceListAsync(code, Actor(u), dto?.Reason ?? "Yêu cầu điều chỉnh lại biên lợi nhuận");
                return r is null ? Results.NotFound(new { error = $"Không tìm thấy bảng giá {code}." }) : Results.Ok(r);
            }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();

        app.MapPost("/api/v2/pricelists/{code}/suspend", async (string code, SuspendDto? dto, IPricingService svc, ClaimsPrincipal u) =>
        {
            try
            {
                var r = await svc.SuspendPriceListAsync(code, Actor(u), dto?.Reason ?? "Đóng băng khẩn cấp", dto?.RollbackPrevious ?? true);
                return r is null ? Results.NotFound(new { error = $"Không tìm thấy bảng giá {code}." }) : Results.Ok(r);
            }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();

        app.MapPost("/api/v2/pricelists/{code}/archive", async (string code, IPricingService svc, ClaimsPrincipal u) =>
        {
            try
            {
                var r = await svc.ArchivePriceListAsync(code, Actor(u));
                return r is null ? Results.NotFound(new { error = $"Không tìm thấy bảng giá {code}." }) : Results.Ok(r);
            }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();

        // ===== Dynamic Price & Margin Simulator =====
        app.MapPost("/api/v2/simulator/calculate", async (SimulatorRequestDto dto, IPricingService svc) =>
        {
            try { return Results.Ok(await svc.SimulateDynamicPriceAsync(dto)); }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();

        // ===== Master Data: SKU & Product Costs =====
        app.MapGet("/api/v2/masters/product-costs", async (string? search, string? category, int? page, int? pageSize, MasterAndBiService svc) =>
            Results.Ok(await svc.ListProductCostsAsync(search, category, page ?? 1, pageSize ?? 15))).RequireAuthorization();

        app.MapPost("/api/v2/masters/product-costs", async (ProductCost dto, MasterAndBiService svc, ClaimsPrincipal u) =>
        {
            try { return Results.Ok(await svc.UpsertProductCostAsync(dto, Actor(u))); }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();

        app.MapPut("/api/v2/masters/product-costs/{itemCode}", async (string itemCode, ProductCost dto, MasterAndBiService svc, ClaimsPrincipal u) =>
        {
            dto.ItemCode = itemCode;
            try { return Results.Ok(await svc.UpsertProductCostAsync(dto, Actor(u))); }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();

        app.MapDelete("/api/v2/masters/product-costs/{itemCode}", async (string itemCode, MasterAndBiService svc, ClaimsPrincipal u) =>
            await svc.DeleteProductCostAsync(itemCode, Actor(u)) ? Results.Ok(new { ok = true }) : Results.NotFound()).RequireAuthorization();

        // ===== Master Data: Customer Tiers & Volume Brackets =====
        app.MapGet("/api/v2/masters/customer-tiers", async (string? search, int? page, int? pageSize, MasterAndBiService svc) =>
            Results.Ok(await svc.ListCustomerTiersAsync(search, page ?? 1, pageSize ?? 15))).RequireAuthorization();

        app.MapPost("/api/v2/masters/customer-tiers", async (CustomerTier dto, MasterAndBiService svc, ClaimsPrincipal u) =>
        {
            try { return Results.Ok(await svc.UpsertCustomerTierAsync(dto, Actor(u))); }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();

        app.MapPut("/api/v2/masters/customer-tiers/{tierCode}", async (string tierCode, CustomerTier dto, MasterAndBiService svc, ClaimsPrincipal u) =>
        {
            dto.TierCode = tierCode;
            try { return Results.Ok(await svc.UpsertCustomerTierAsync(dto, Actor(u))); }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();

        app.MapDelete("/api/v2/masters/customer-tiers/{tierCode}", async (string tierCode, MasterAndBiService svc, ClaimsPrincipal u) =>
            await svc.DeleteCustomerTierAsync(tierCode, Actor(u)) ? Results.Ok(new { ok = true }) : Results.NotFound()).RequireAuthorization();

        app.MapGet("/api/v2/masters/volume-brackets", async (string? search, int? page, int? pageSize, MasterAndBiService svc) =>
            Results.Ok(await svc.ListVolumeBracketsAsync(search, page ?? 1, pageSize ?? 15))).RequireAuthorization();

        app.MapPost("/api/v2/masters/volume-brackets", async (VolumeBracket dto, MasterAndBiService svc, ClaimsPrincipal u) =>
        {
            try { return Results.Ok(await svc.UpsertVolumeBracketAsync(dto, Actor(u))); }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();

        app.MapDelete("/api/v2/masters/volume-brackets/{bracketCode}", async (string bracketCode, MasterAndBiService svc, ClaimsPrincipal u) =>
            await svc.DeleteVolumeBracketAsync(bracketCode, Actor(u)) ? Results.Ok(new { ok = true }) : Results.NotFound()).RequireAuthorization();

        // ===== Master Data: Sales Channels & Fee Rules =====
        app.MapGet("/api/v2/masters/channel-fees", async (string? search, int? page, int? pageSize, MasterAndBiService svc) =>
            Results.Ok(await svc.ListChannelFeesAsync(search, page ?? 1, pageSize ?? 15))).RequireAuthorization();

        app.MapPost("/api/v2/masters/channel-fees", async (SalesChannelFee dto, MasterAndBiService svc, ClaimsPrincipal u) =>
        {
            try { return Results.Ok(await svc.UpsertChannelFeeAsync(dto, Actor(u))); }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();

        app.MapPut("/api/v2/masters/channel-fees/{channelCode}", async (string channelCode, SalesChannelFee dto, MasterAndBiService svc, ClaimsPrincipal u) =>
        {
            dto.ChannelCode = channelCode;
            try { return Results.Ok(await svc.UpsertChannelFeeAsync(dto, Actor(u))); }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();

        app.MapDelete("/api/v2/masters/channel-fees/{channelCode}", async (string channelCode, MasterAndBiService svc, ClaimsPrincipal u) =>
            await svc.DeleteChannelFeeAsync(channelCode, Actor(u)) ? Results.Ok(new { ok = true }) : Results.NotFound()).RequireAuthorization();

        // ===== Master Data: Margin Guardrails =====
        app.MapGet("/api/v2/masters/guardrails", async (string? search, int? page, int? pageSize, MasterAndBiService svc) =>
            Results.Ok(await svc.ListGuardrailsAsync(search, page ?? 1, pageSize ?? 15))).RequireAuthorization();

        app.MapPost("/api/v2/masters/guardrails", async (MarginGuardrail dto, MasterAndBiService svc, ClaimsPrincipal u) =>
        {
            try { return Results.Ok(await svc.UpsertGuardrailAsync(dto, Actor(u))); }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();

        app.MapPut("/api/v2/masters/guardrails/{ruleCode}", async (string ruleCode, MarginGuardrail dto, MasterAndBiService svc, ClaimsPrincipal u) =>
        {
            dto.RuleCode = ruleCode;
            try { return Results.Ok(await svc.UpsertGuardrailAsync(dto, Actor(u))); }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();

        app.MapDelete("/api/v2/masters/guardrails/{ruleCode}", async (string ruleCode, MasterAndBiService svc, ClaimsPrincipal u) =>
            await svc.DeleteGuardrailAsync(ruleCode, Actor(u)) ? Results.Ok(new { ok = true }) : Results.NotFound()).RequireAuthorization();

        // ===== Master Data: Tax Rules & Promotions =====
        app.MapGet("/api/v2/masters/tax-rules", async (string? search, int? page, int? pageSize, MasterAndBiService svc) =>
            Results.Ok(await svc.ListTaxRulesAsync(search, page ?? 1, pageSize ?? 15))).RequireAuthorization();

        app.MapPost("/api/v2/masters/tax-rules", async (TaxRule dto, MasterAndBiService svc, ClaimsPrincipal u) =>
        {
            try { return Results.Ok(await svc.UpsertTaxRuleAsync(dto, Actor(u))); }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();

        app.MapDelete("/api/v2/masters/tax-rules/{taxCode}", async (string taxCode, MasterAndBiService svc, ClaimsPrincipal u) =>
            await svc.DeleteTaxRuleAsync(taxCode, Actor(u)) ? Results.Ok(new { ok = true }) : Results.NotFound()).RequireAuthorization();

        app.MapGet("/api/v2/masters/promotions", async (string? search, int? page, int? pageSize, MasterAndBiService svc) =>
            Results.Ok(await svc.ListPromotionsAsync(search, page ?? 1, pageSize ?? 15))).RequireAuthorization();

        app.MapPost("/api/v2/masters/promotions", async (PromotionCampaign dto, MasterAndBiService svc, ClaimsPrincipal u) =>
        {
            try { return Results.Ok(await svc.UpsertPromotionAsync(dto, Actor(u))); }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();

        app.MapDelete("/api/v2/masters/promotions/{promoCode}", async (string promoCode, MasterAndBiService svc, ClaimsPrincipal u) =>
            await svc.DeletePromotionAsync(promoCode, Actor(u)) ? Results.Ok(new { ok = true }) : Results.NotFound()).RequireAuthorization();

        // ===== Master Data: Organizations =====
        app.MapGet("/api/v2/masters/organizations", async (string? search, int? page, int? pageSize, MasterAndBiService svc, ITenantContext tc, ClaimsPrincipal u) =>
        {
            var isAdmin = tc.OrgId == TenantContext.DefaultOrgId && Roles(u).Any(r =>
                r.Equals("Admin", StringComparison.OrdinalIgnoreCase) ||
                r.Equals("SystemAdmin", StringComparison.OrdinalIgnoreCase) ||
                r.Equals("PricingAdmin", StringComparison.OrdinalIgnoreCase));
            return Results.Ok(await svc.ListOrgsAsync(search, page ?? 1, pageSize ?? 15, isAdmin));
        }).RequireAuthorization();

        // ===== Competitor Benchmark & Price-War Alert Queue =====
        app.MapGet("/api/v2/competitors", async (string? search, string? alertStatus, string? channel, int? page, int? pageSize, MasterAndBiService svc) =>
            Results.Ok(await svc.ListCompetitorsAsync(search, alertStatus, channel, page ?? 1, pageSize ?? 15))).RequireAuthorization();

        app.MapPost("/api/v2/competitors", async (CompetitorPrice dto, MasterAndBiService svc, ClaimsPrincipal u) =>
        {
            try { return Results.Ok(await svc.UpsertCompetitorAsync(dto, Actor(u))); }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();

        app.MapPut("/api/v2/competitors/{id:long}", async (long id, CompetitorPrice dto, MasterAndBiService svc, ClaimsPrincipal u) =>
        {
            dto.Id = id;
            try { return Results.Ok(await svc.UpsertCompetitorAsync(dto, Actor(u))); }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();

        app.MapPost("/api/v2/competitors/{id:long}/resolve", async (long id, CompetitorActionDto dto, MasterAndBiService svc, ClaimsPrincipal u) =>
        {
            try
            {
                var r = await svc.ResolveCompetitorAlertAsync(id, dto.Action, Actor(u));
                return r is null ? Results.NotFound() : Results.Ok(r);
            }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();

        app.MapDelete("/api/v2/competitors/{id:long}", async (long id, MasterAndBiService svc, ClaimsPrincipal u) =>
            await svc.DeleteCompetitorAsync(id, Actor(u)) ? Results.Ok(new { ok = true }) : Results.NotFound()).RequireAuthorization();

        // ===== Deal Desk Override Queue =====
        app.MapGet("/api/v2/overrides", async (string? status, int? page, int? pageSize, MasterAndBiService svc) =>
            Results.Ok(await svc.ListOverridesAsync(status, page ?? 1, pageSize ?? 15))).RequireAuthorization();

        app.MapPost("/api/v2/overrides", async (PriceOverrideRequest dto, MasterAndBiService svc, ClaimsPrincipal u) =>
        {
            try { return Results.Ok(await svc.CreateOverrideAsync(dto, Actor(u))); }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();

        app.MapPost("/api/v2/overrides/{code}/decide", async (string code, OverrideDecisionDto dto, MasterAndBiService svc, ClaimsPrincipal u) =>
        {
            try
            {
                var r = await svc.DecideOverrideAsync(code, dto.Approve, dto.Note ?? "", Actor(u));
                return r is null ? Results.NotFound() : Results.Ok(r);
            }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();

        // ===== BI Reports & Audit Ledger =====
        app.MapGet("/api/v2/reports/bi", async (MasterAndBiService svc) => Results.Ok(await svc.GetBiReportsAsync())).RequireAuthorization();
        app.MapGet("/api/v2/reports/audit", async (string? search, int? page, int? pageSize, MasterAndBiService svc) =>
            Results.Ok(await svc.ListAuditLogsAsync(search, page ?? 1, pageSize ?? 15))).RequireAuthorization();
    }
}

public record ApproveDto(bool ActivateNow = true, string? Note = null);
public record ReasonDto(string? Reason = null);
public record SuspendDto(string? Reason = null, bool RollbackPrevious = true);
public record CompetitorActionDto(string Action);
public record OverrideDecisionDto(bool Approve, string? Note = null);
