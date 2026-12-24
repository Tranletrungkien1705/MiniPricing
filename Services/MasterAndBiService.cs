using Microsoft.EntityFrameworkCore;
using MiniPricing.Data;
using MiniPricing.Models;

namespace MiniPricing.Services;

public sealed record PagedResult<T>(int Page, int PageSize, int TotalCount, int TotalPages, IReadOnlyList<T> Items);

public sealed class MasterAndBiService(AppDbContext db, ITenantContext tenant)
{
    private Guid Org => tenant.OrgId;

    private static PagedResult<T> Paginate<T>(IReadOnlyList<T> all, int page, int pageSize)
    {
        var ps = Math.Clamp(pageSize <= 0 ? 15 : pageSize, 1, 200);
        var total = all.Count;
        var totalPages = Math.Max(1, (int)Math.Ceiling(total / (double)ps));
        var p = Math.Clamp(page, 1, totalPages);
        var slice = all.Skip((p - 1) * ps).Take(ps).ToList();
        return new PagedResult<T>(p, ps, total, totalPages, slice);
    }

    // ===== 1. SKU Catalog & Product Costs =====
    public async Task<PagedResult<ProductCost>> ListProductCostsAsync(string? search, string? category, int page = 1, int pageSize = 15)
    {
        var q = db.ProductCosts.AsNoTracking().Where(x => x.OrgId == Org);
        if (!string.IsNullOrWhiteSpace(category))
            q = q.Where(x => x.CategoryCode == category.Trim().ToUpperInvariant());
        var all = await q.OrderBy(x => x.ItemCode).ToListAsync();
        if (!string.IsNullOrWhiteSpace(search))
        {
            var s = search.Trim();
            all = all.Where(x =>
                x.ItemCode.Contains(s, StringComparison.OrdinalIgnoreCase) ||
                x.SkuName.Contains(s, StringComparison.OrdinalIgnoreCase) ||
                x.Brand.Contains(s, StringComparison.OrdinalIgnoreCase) ||
                x.CategoryCode.Contains(s, StringComparison.OrdinalIgnoreCase)).ToList();
        }
        return Paginate(all, page, pageSize);
    }

    public async Task<ProductCost> UpsertProductCostAsync(ProductCost dto, string actor)
    {
        var code = dto.ItemCode.Trim().ToUpperInvariant();
        if (string.IsNullOrWhiteSpace(code) || string.IsNullOrWhiteSpace(dto.SkuName))
            throw new InvalidOperationException("Cần ItemCode và Tên SKU.");
        if (dto.BaseCostVnd < 0) throw new InvalidOperationException("Giá vốn không hợp lệ.");

        var landed = Math.Round(dto.BaseCostVnd * (1m + dto.ImportDutyPct / 100m) + dto.InboundFreightVnd, 0);
        var existing = await db.ProductCosts.FirstOrDefaultAsync(x => x.OrgId == Org && x.ItemCode == code);
        if (existing == null)
        {
            dto.Id = 0;
            dto.OrgId = Org;
            dto.ItemCode = code;
            dto.CategoryCode = string.IsNullOrWhiteSpace(dto.CategoryCode) ? "GENERAL" : dto.CategoryCode.Trim().ToUpperInvariant();
            dto.BaseUom = string.IsNullOrWhiteSpace(dto.BaseUom) ? "CAI" : dto.BaseUom.Trim().ToUpperInvariant();
            dto.LandedCostVnd = landed;
            dto.ImageUrl = string.IsNullOrWhiteSpace(dto.ImageUrl) ? null : dto.ImageUrl.Trim();
            dto.VideoUrl = string.IsNullOrWhiteSpace(dto.VideoUrl) ? null : dto.VideoUrl.Trim();
            dto.PdfUrl = string.IsNullOrWhiteSpace(dto.PdfUrl) ? null : dto.PdfUrl.Trim();
            dto.UpdatedAt = DateTime.UtcNow;
            db.ProductCosts.Add(dto);
            await db.SaveChangesAsync();
            await LogMasterAuditAsync("ProductCost", code, "CREATE_SKU_COST", code, $"Tạo SKU & giá vốn {landed:N0}đ", actor);
            return dto;
        }

        existing.SkuName = dto.SkuName.Trim();
        existing.CategoryCode = string.IsNullOrWhiteSpace(dto.CategoryCode) ? existing.CategoryCode : dto.CategoryCode.Trim().ToUpperInvariant();
        existing.Brand = dto.Brand.Trim();
        existing.BaseUom = string.IsNullOrWhiteSpace(dto.BaseUom) ? existing.BaseUom : dto.BaseUom.Trim().ToUpperInvariant();
        existing.CostingMethod = string.IsNullOrWhiteSpace(dto.CostingMethod) ? existing.CostingMethod : dto.CostingMethod;
        existing.BaseCostVnd = dto.BaseCostVnd;
        existing.InboundFreightVnd = dto.InboundFreightVnd;
        existing.ImportDutyPct = dto.ImportDutyPct;
        existing.LandedCostVnd = landed;
        existing.VatRatePct = dto.VatRatePct;
        existing.TaxCode = string.IsNullOrWhiteSpace(dto.TaxCode) ? existing.TaxCode : dto.TaxCode;
        existing.AgingDays = dto.AgingDays;
        existing.CostSourceApp = string.IsNullOrWhiteSpace(dto.CostSourceApp) ? existing.CostSourceApp : dto.CostSourceApp;
        existing.ImageUrl = string.IsNullOrWhiteSpace(dto.ImageUrl) ? null : dto.ImageUrl.Trim();
        existing.VideoUrl = string.IsNullOrWhiteSpace(dto.VideoUrl) ? null : dto.VideoUrl.Trim();
        existing.PdfUrl = string.IsNullOrWhiteSpace(dto.PdfUrl) ? null : dto.PdfUrl.Trim();
        existing.IsActive = dto.IsActive;
        existing.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        await LogMasterAuditAsync("ProductCost", code, "UPDATE_SKU_COST", code, $"Cập nhật giá vốn {landed:N0}đ", actor);
        return existing;
    }

    public async Task<bool> DeleteProductCostAsync(string itemCode, string actor)
    {
        var code = itemCode.Trim().ToUpperInvariant();
        var item = await db.ProductCosts.FirstOrDefaultAsync(x => x.OrgId == Org && x.ItemCode == code);
        if (item == null) return false;
        db.ProductCosts.Remove(item);
        await db.SaveChangesAsync();
        await LogMasterAuditAsync("ProductCost", code, "DELETE_SKU_COST", code, "Xóa SKU khỏi danh mục giá vốn", actor);
        return true;
    }

    // ===== 2. Customer Tiers & Volume Brackets =====
    public async Task<PagedResult<CustomerTier>> ListCustomerTiersAsync(string? search, int page = 1, int pageSize = 15)
    {
        var all = await db.CustomerTiers.AsNoTracking().Where(x => x.OrgId == Org).OrderByDescending(x => x.Priority).ThenBy(x => x.TierCode).ToListAsync();
        if (!string.IsNullOrWhiteSpace(search))
        {
            var s = search.Trim();
            all = all.Where(x => x.TierCode.Contains(s, StringComparison.OrdinalIgnoreCase)
                || x.TierName.Contains(s, StringComparison.OrdinalIgnoreCase)
                || x.TierGroup.Contains(s, StringComparison.OrdinalIgnoreCase)).ToList();
        }
        return Paginate(all, page, pageSize);
    }

    public async Task<CustomerTier> UpsertCustomerTierAsync(CustomerTier dto, string actor)
    {
        var code = dto.TierCode.Trim();
        if (string.IsNullOrWhiteSpace(code) || string.IsNullOrWhiteSpace(dto.TierName))
            throw new InvalidOperationException("Cần TierCode và TierName.");
        var existing = await db.CustomerTiers.FirstOrDefaultAsync(x => x.OrgId == Org && x.TierCode == code);
        if (existing == null)
        {
            dto.Id = 0; dto.OrgId = Org; dto.TierCode = code;
            db.CustomerTiers.Add(dto);
            await db.SaveChangesAsync();
            await LogMasterAuditAsync("CustomerTier", code, "CREATE_TIER", null, $"Tạo hạng KH {dto.TierName}", actor);
            return dto;
        }
        existing.TierName = dto.TierName.Trim();
        existing.TierGroup = dto.TierGroup;
        existing.DefaultDiscountPct = dto.DefaultDiscountPct;
        existing.CreditTermDays = dto.CreditTermDays;
        existing.MinQuarterlyQuotaVnd = dto.MinQuarterlyQuotaVnd;
        existing.FallbackTierCode = dto.FallbackTierCode;
        existing.AllowDealDeskOverride = dto.AllowDealDeskOverride;
        existing.MaxOverridePct = dto.MaxOverridePct;
        existing.Priority = dto.Priority;
        existing.IsActive = dto.IsActive;
        await db.SaveChangesAsync();
        await LogMasterAuditAsync("CustomerTier", code, "UPDATE_TIER", null, $"Cập nhật hạng KH {dto.TierName}", actor);
        return existing;
    }

    public async Task<bool> DeleteCustomerTierAsync(string tierCode, string actor)
    {
        var t = await db.CustomerTiers.FirstOrDefaultAsync(x => x.OrgId == Org && x.TierCode == tierCode);
        if (t == null) return false;
        db.CustomerTiers.Remove(t);
        await db.SaveChangesAsync();
        await LogMasterAuditAsync("CustomerTier", tierCode, "DELETE_TIER", null, $"Xóa hạng KH {tierCode}", actor);
        return true;
    }

    public async Task<PagedResult<VolumeBracket>> ListVolumeBracketsAsync(string? search, int page = 1, int pageSize = 15)
    {
        var all = await db.VolumeBrackets.AsNoTracking().Where(x => x.OrgId == Org).OrderBy(x => x.MinQty).ToListAsync();
        if (!string.IsNullOrWhiteSpace(search))
        {
            var s = search.Trim();
            all = all.Where(x => x.BracketCode.Contains(s, StringComparison.OrdinalIgnoreCase)
                || x.BracketName.Contains(s, StringComparison.OrdinalIgnoreCase)
                || (x.TierCode ?? "").Contains(s, StringComparison.OrdinalIgnoreCase)).ToList();
        }
        return Paginate(all, page, pageSize);
    }

    public async Task<VolumeBracket> UpsertVolumeBracketAsync(VolumeBracket dto, string actor)
    {
        var code = dto.BracketCode.Trim().ToUpperInvariant();
        if (string.IsNullOrWhiteSpace(code) || dto.MinQty <= 0)
            throw new InvalidOperationException("Cần BracketCode và MinQty > 0.");
        var existing = await db.VolumeBrackets.FirstOrDefaultAsync(x => x.OrgId == Org && x.BracketCode == code);
        if (existing == null)
        {
            dto.Id = 0; dto.OrgId = Org; dto.BracketCode = code;
            db.VolumeBrackets.Add(dto);
            await db.SaveChangesAsync();
            await LogMasterAuditAsync("VolumeBracket", code, "CREATE_BRACKET", null, $"Tạo bậc MOQ {code}", actor);
            return dto;
        }
        existing.BracketName = dto.BracketName;
        existing.ChannelCode = dto.ChannelCode;
        existing.TierCode = dto.TierCode;
        existing.MinQty = dto.MinQty;
        existing.MaxQty = dto.MaxQty;
        existing.ExtraDiscountPct = dto.ExtraDiscountPct;
        existing.Priority = dto.Priority;
        existing.IsActive = dto.IsActive;
        await db.SaveChangesAsync();
        await LogMasterAuditAsync("VolumeBracket", code, "UPDATE_BRACKET", null, $"Cập nhật bậc MOQ {code}", actor);
        return existing;
    }

    public async Task<bool> DeleteVolumeBracketAsync(string bracketCode, string actor)
    {
        var code = bracketCode.Trim().ToUpperInvariant();
        var item = await db.VolumeBrackets.FirstOrDefaultAsync(x => x.OrgId == Org && x.BracketCode == code);
        if (item == null) return false;
        db.VolumeBrackets.Remove(item);
        await db.SaveChangesAsync();
        await LogMasterAuditAsync("VolumeBracket", code, "DELETE_BRACKET", null, $"Xóa bậc MOQ {code}", actor);
        return true;
    }

    // ===== 3. Sales Channels & Fee Rules =====
    public async Task<PagedResult<SalesChannelFee>> ListChannelFeesAsync(string? search, int page = 1, int pageSize = 15)
    {
        var all = await db.SalesChannelFees.AsNoTracking().Where(x => x.OrgId == Org).OrderBy(x => x.ChannelCode).ToListAsync();
        if (!string.IsNullOrWhiteSpace(search))
        {
            var s = search.Trim();
            all = all.Where(x => x.ChannelCode.Contains(s, StringComparison.OrdinalIgnoreCase)
                || x.ChannelName.Contains(s, StringComparison.OrdinalIgnoreCase)
                || x.ChannelType.Contains(s, StringComparison.OrdinalIgnoreCase)).ToList();
        }
        return Paginate(all, page, pageSize);
    }

    public async Task<SalesChannelFee> UpsertChannelFeeAsync(SalesChannelFee dto, string actor)
    {
        var code = dto.ChannelCode.Trim().ToUpperInvariant();
        if (string.IsNullOrWhiteSpace(code) || string.IsNullOrWhiteSpace(dto.ChannelName))
            throw new InvalidOperationException("Cần ChannelCode và ChannelName.");
        var existing = await db.SalesChannelFees.FirstOrDefaultAsync(x => x.OrgId == Org && x.ChannelCode == code);
        if (existing == null)
        {
            dto.Id = 0; dto.OrgId = Org; dto.ChannelCode = code;
            db.SalesChannelFees.Add(dto);
            await db.SaveChangesAsync();
            await LogMasterAuditAsync("SalesChannelFee", code, "CREATE_CHANNEL_FEE", null, $"Tạo biểu phí kênh {code}", actor);
            return dto;
        }
        existing.ChannelName = dto.ChannelName.Trim();
        existing.ChannelType = dto.ChannelType;
        existing.PlatformCommissionPct = dto.PlatformCommissionPct;
        existing.PaymentFeePct = dto.PaymentFeePct;
        existing.FreeshipXtraPct = dto.FreeshipXtraPct;
        existing.VoucherXtraPct = dto.VoucherXtraPct;
        existing.PiShipFixedVnd = dto.PiShipFixedVnd;
        existing.AffiliateDefaultPct = dto.AffiliateDefaultPct;
        existing.ExpectedReturnRtoPct = dto.ExpectedReturnRtoPct;
        existing.ReturnLogisticsCostVnd = dto.ReturnLogisticsCostVnd;
        existing.PackagingCostVnd = dto.PackagingCostVnd;
        existing.PlatformTaxWithholdingPct = dto.PlatformTaxWithholdingPct;
        existing.IsActive = dto.IsActive;
        await db.SaveChangesAsync();
        await LogMasterAuditAsync("SalesChannelFee", code, "UPDATE_CHANNEL_FEE", null, $"Cập nhật biểu phí kênh {code}", actor);
        return existing;
    }

    public async Task<bool> DeleteChannelFeeAsync(string channelCode, string actor)
    {
        var code = channelCode.Trim().ToUpperInvariant();
        var item = await db.SalesChannelFees.FirstOrDefaultAsync(x => x.OrgId == Org && x.ChannelCode == code);
        if (item == null) return false;
        db.SalesChannelFees.Remove(item);
        await db.SaveChangesAsync();
        await LogMasterAuditAsync("SalesChannelFee", code, "DELETE_CHANNEL_FEE", null, $"Xóa kênh {code}", actor);
        return true;
    }

    // ===== 4. Margin Guardrails =====
    public async Task<PagedResult<MarginGuardrail>> ListGuardrailsAsync(string? search, int page = 1, int pageSize = 15)
    {
        var all = await db.MarginGuardrails.AsNoTracking().Where(x => x.OrgId == Org).OrderBy(x => x.RuleCode).ToListAsync();
        if (!string.IsNullOrWhiteSpace(search))
        {
            var s = search.Trim();
            all = all.Where(x => x.RuleCode.Contains(s, StringComparison.OrdinalIgnoreCase)
                || x.ScopeType.Contains(s, StringComparison.OrdinalIgnoreCase)
                || x.ScopeValue.Contains(s, StringComparison.OrdinalIgnoreCase)).ToList();
        }
        return Paginate(all, page, pageSize);
    }

    public async Task<MarginGuardrail> UpsertGuardrailAsync(MarginGuardrail dto, string actor)
    {
        var code = dto.RuleCode.Trim().ToUpperInvariant();
        if (string.IsNullOrWhiteSpace(code)) throw new InvalidOperationException("Cần RuleCode.");
        var existing = await db.MarginGuardrails.FirstOrDefaultAsync(x => x.OrgId == Org && x.RuleCode == code);
        if (existing == null)
        {
            dto.Id = 0; dto.OrgId = Org; dto.RuleCode = code;
            db.MarginGuardrails.Add(dto);
            await db.SaveChangesAsync();
            await LogMasterAuditAsync("MarginGuardrail", code, "CREATE_GUARDRAIL", null, $"Tạo Margin Guardrail {code} (Floor {dto.MinFloorMarginPct}%)", actor);
            return dto;
        }
        existing.ScopeType = dto.ScopeType;
        existing.ScopeValue = dto.ScopeValue;
        existing.ChannelCode = dto.ChannelCode;
        existing.MinFloorMarginPct = dto.MinFloorMarginPct;
        existing.WarningMarginPct = dto.WarningMarginPct;
        existing.TargetMarginPct = dto.TargetMarginPct;
        existing.MaxDiscountFromMsrpPct = dto.MaxDiscountFromMsrpPct;
        existing.HardBlockBelowFloor = dto.HardBlockBelowFloor;
        existing.RequireL1BelowPct = dto.RequireL1BelowPct;
        existing.RequireL2BelowPct = dto.RequireL2BelowPct;
        existing.AutoFreezeOnBreach = dto.AutoFreezeOnBreach;
        existing.IsActive = dto.IsActive;
        await db.SaveChangesAsync();
        await LogMasterAuditAsync("MarginGuardrail", code, "UPDATE_GUARDRAIL", null, $"Cập nhật Guardrail {code} (Floor {dto.MinFloorMarginPct}%)", actor);
        return existing;
    }

    public async Task<bool> DeleteGuardrailAsync(string ruleCode, string actor)
    {
        var code = ruleCode.Trim().ToUpperInvariant();
        var item = await db.MarginGuardrails.FirstOrDefaultAsync(x => x.OrgId == Org && x.RuleCode == code);
        if (item == null) return false;
        db.MarginGuardrails.Remove(item);
        await db.SaveChangesAsync();
        await LogMasterAuditAsync("MarginGuardrail", code, "DELETE_GUARDRAIL", null, $"Xóa Guardrail {code}", actor);
        return true;
    }

    // ===== 5. Tax Rules & Promotions =====
    public async Task<PagedResult<TaxRule>> ListTaxRulesAsync(string? search, int page = 1, int pageSize = 15)
    {
        var all = (await db.TaxRules.AsNoTracking().Where(x => x.OrgId == Org).ToListAsync())
            .OrderByDescending(x => x.VatRatePct)
            .ToList();
        if (!string.IsNullOrWhiteSpace(search))
        {
            var s = search.Trim();
            all = all.Where(x => x.TaxCode.Contains(s, StringComparison.OrdinalIgnoreCase)
                || x.TaxName.Contains(s, StringComparison.OrdinalIgnoreCase)
                || x.LegalReferenceNo.Contains(s, StringComparison.OrdinalIgnoreCase)).ToList();
        }
        return Paginate(all, page, pageSize);
    }

    public async Task<TaxRule> UpsertTaxRuleAsync(TaxRule dto, string actor)
    {
        var code = dto.TaxCode.Trim().ToUpperInvariant();
        if (string.IsNullOrWhiteSpace(code) || string.IsNullOrWhiteSpace(dto.TaxName))
            throw new InvalidOperationException("Cần TaxCode và TaxName.");
        var existing = await db.TaxRules.FirstOrDefaultAsync(x => x.OrgId == Org && x.TaxCode == code);
        if (existing == null)
        {
            dto.Id = 0; dto.OrgId = Org; dto.TaxCode = code;
            db.TaxRules.Add(dto);
            await db.SaveChangesAsync();
            await LogMasterAuditAsync("TaxRule", code, "CREATE_TAX", null, $"Tạo thuế {code}", actor);
            return dto;
        }
        existing.TaxName = dto.TaxName;
        existing.VatRatePct = dto.VatRatePct;
        existing.IsVatReduction2026 = dto.IsVatReduction2026;
        existing.LegalReferenceNo = dto.LegalReferenceNo;
        existing.ApplicableSector = dto.ApplicableSector;
        existing.PriceDisplayMode = dto.PriceDisplayMode;
        existing.IsActive = dto.IsActive;
        await db.SaveChangesAsync();
        await LogMasterAuditAsync("TaxRule", code, "UPDATE_TAX", null, $"Cập nhật thuế {code}", actor);
        return existing;
    }

    public async Task<bool> DeleteTaxRuleAsync(string taxCode, string actor)
    {
        var code = taxCode.Trim().ToUpperInvariant();
        var item = await db.TaxRules.FirstOrDefaultAsync(x => x.OrgId == Org && x.TaxCode == code);
        if (item == null) return false;
        db.TaxRules.Remove(item);
        await db.SaveChangesAsync();
        return true;
    }

    public async Task<PagedResult<PromotionCampaign>> ListPromotionsAsync(string? search, int page = 1, int pageSize = 15)
    {
        var all = await db.PromotionCampaigns.AsNoTracking().Where(x => x.OrgId == Org).OrderByDescending(x => x.StartAt).ToListAsync();
        if (!string.IsNullOrWhiteSpace(search))
        {
            var s = search.Trim();
            all = all.Where(x => x.PromoCode.Contains(s, StringComparison.OrdinalIgnoreCase)
                || x.PromoName.Contains(s, StringComparison.OrdinalIgnoreCase)
                || x.ChannelCode.Contains(s, StringComparison.OrdinalIgnoreCase)).ToList();
        }
        return Paginate(all, page, pageSize);
    }

    public async Task<PromotionCampaign> UpsertPromotionAsync(PromotionCampaign dto, string actor)
    {
        var code = dto.PromoCode.Trim().ToUpperInvariant();
        if (string.IsNullOrWhiteSpace(code) || string.IsNullOrWhiteSpace(dto.PromoName))
            throw new InvalidOperationException("Cần PromoCode và PromoName.");
        if (dto.DiscountType == "Pct" && dto.DiscountValue > 50m && string.IsNullOrWhiteSpace(dto.GovNotificationNo))
            throw new InvalidOperationException("Khuyến mãi >50% bắt buộc nhập Số văn bản xác nhận Sở/Bộ Công Thương (Nghị định 81/2018 & 128/2024).");

        var existing = await db.PromotionCampaigns.FirstOrDefaultAsync(x => x.OrgId == Org && x.PromoCode == code);
        if (existing == null)
        {
            dto.Id = 0; dto.OrgId = Org; dto.PromoCode = code;
            db.PromotionCampaigns.Add(dto);
            await db.SaveChangesAsync();
            await LogMasterAuditAsync("PromotionCampaign", code, "CREATE_PROMO", null, $"Tạo khuyến mãi {code}", actor);
            return dto;
        }
        existing.PromoName = dto.PromoName;
        existing.PromoType = dto.PromoType;
        existing.ChannelCode = dto.ChannelCode;
        existing.StackableGroup = dto.StackableGroup;
        existing.IsStackable = dto.IsStackable;
        existing.DiscountType = dto.DiscountType;
        existing.DiscountValue = dto.DiscountValue;
        existing.MinOrderValueVnd = dto.MinOrderValueVnd;
        existing.BudgetCapVnd = dto.BudgetCapVnd;
        existing.BurnedBudgetVnd = dto.BurnedBudgetVnd;
        existing.GovNotificationNo = dto.GovNotificationNo;
        existing.StartAt = dto.StartAt;
        existing.EndAt = dto.EndAt;
        existing.ApprovalStatus = dto.ApprovalStatus;
        existing.IsActive = dto.IsActive;
        await db.SaveChangesAsync();
        await LogMasterAuditAsync("PromotionCampaign", code, "UPDATE_PROMO", null, $"Cập nhật khuyến mãi {code}", actor);
        return existing;
    }

    public async Task<bool> DeletePromotionAsync(string promoCode, string actor)
    {
        var code = promoCode.Trim().ToUpperInvariant();
        var item = await db.PromotionCampaigns.FirstOrDefaultAsync(x => x.OrgId == Org && x.PromoCode == code);
        if (item == null) return false;
        db.PromotionCampaigns.Remove(item);
        await db.SaveChangesAsync();
        return true;
    }

    // ===== 6. Competitor Benchmark & Price-War Alert Queue =====
    public async Task<object> ListCompetitorsAsync(string? search, string? alertStatus, string? channel, int page = 1, int pageSize = 15)
    {
        var all = await db.CompetitorPrices.AsNoTracking().Where(x => x.OrgId == Org).OrderByDescending(x => x.CapturedAt).ToListAsync();
        var alertQueue = all.Where(x => x.AlertStatus is "PriceWarAlert" or "CompetitorDumping").ToList();

        if (!string.IsNullOrWhiteSpace(alertStatus))
            all = all.Where(x => string.Equals(x.AlertStatus, alertStatus, StringComparison.OrdinalIgnoreCase)).ToList();
        if (!string.IsNullOrWhiteSpace(channel))
            all = all.Where(x => string.Equals(x.CompetitorChannel, channel, StringComparison.OrdinalIgnoreCase)).ToList();
        if (!string.IsNullOrWhiteSpace(search))
        {
            var s = search.Trim();
            all = all.Where(x => x.ItemCode.Contains(s, StringComparison.OrdinalIgnoreCase)
                || x.CompetitorName.Contains(s, StringComparison.OrdinalIgnoreCase)
                || x.CompetitorChannel.Contains(s, StringComparison.OrdinalIgnoreCase)).ToList();
        }

        var paged = Paginate(all, page, pageSize);
        return new
        {
            paged.Page,
            paged.PageSize,
            paged.TotalCount,
            paged.TotalPages,
            paged.Items,
            alertQueueCount = alertQueue.Count,
            circuitBreakerCount = all.Count(x => x.CircuitBreakerTriggered),
            avgPpi = all.Count > 0 ? Math.Round(all.Average(x => x.PpiIndex), 1) : 100m
        };
    }

    public async Task<CompetitorPrice> UpsertCompetitorAsync(CompetitorPrice dto, string actor)
    {
        if (string.IsNullOrWhiteSpace(dto.ItemCode) || string.IsNullOrWhiteSpace(dto.CompetitorName))
            throw new InvalidOperationException("Cần ItemCode và Tên đối thủ.");

        var itemCode = dto.ItemCode.Trim().ToUpperInvariant();
        var channel = string.IsNullOrWhiteSpace(dto.CompetitorChannel) ? "SHOPEE" : dto.CompetitorChannel.Trim().ToUpperInvariant();
        var effectiveComp = Math.Max(1m, dto.ObservedListPriceVnd + dto.ShippingFeeVnd - dto.ShopVoucherVnd);

        // Lookup active price & floor price
        var activeIds = await db.PriceLists.AsNoTracking().Where(l => l.OrgId == Org && l.Status == "Active").Select(l => l.Id).ToListAsync();
        var ourItems = await db.PriceItems.AsNoTracking().Where(p => p.OrgId == Org && activeIds.Contains(p.PriceListId) && p.ItemCode == itemCode).ToListAsync();
        var activeOurPrice = ourItems.FirstOrDefault(p => p.Tier.Contains(channel, StringComparison.OrdinalIgnoreCase))?.Price
            ?? ourItems.FirstOrDefault()?.Price;
        var activeFloorPrice = ourItems
            .Where(p => p.Tier.Contains(channel, StringComparison.OrdinalIgnoreCase) && p.FloorPriceVnd.HasValue)
            .Select(p => p.FloorPriceVnd!.Value)
            .FirstOrDefault();
        if (activeFloorPrice <= 0)
            activeFloorPrice = ourItems.Where(p => p.FloorPriceVnd.HasValue).Select(p => p.FloorPriceVnd!.Value).FirstOrDefault();

        // On PUT/update (dto.Id > 0), always recompute from current active PriceItems/ProductCosts so edited SKU/channel never retains stale prices
        var isUpdate = dto.Id > 0;
        var ourPrice = isUpdate
            ? (activeOurPrice ?? effectiveComp)
            : (dto.OurActivePriceVnd > 0 ? dto.OurActivePriceVnd : activeOurPrice ?? effectiveComp);
        var floorPrice = isUpdate
            ? activeFloorPrice
            : (dto.FloorPriceVnd > 0 ? dto.FloorPriceVnd : activeFloorPrice);
        if (floorPrice <= 0)
        {
            var pc = await db.ProductCosts.AsNoTracking().FirstOrDefaultAsync(c => c.OrgId == Org && c.ItemCode == itemCode);
            floorPrice = pc != null ? Math.Round(pc.LandedCostVnd * 1.15m, 0) : Math.Round(ourPrice * 0.78m, 0);
        }

        var gapPct = Math.Round((ourPrice - effectiveComp) / effectiveComp * 100m, 2);
        var ppi = Math.Round(ourPrice / effectiveComp * 100m, 1);
        var dumping = effectiveComp < floorPrice;
        var alert = dumping ? "CompetitorDumping"
            : gapPct > 5m ? "PriceWarAlert"
            : gapPct < -5m ? "UndercutOpportunity"
            : "Normal";

        CompetitorPrice entity;
        if (dto.Id > 0)
        {
            entity = await db.CompetitorPrices.FirstOrDefaultAsync(x => x.OrgId == Org && x.Id == dto.Id)
                ?? throw new InvalidOperationException("Không tìm thấy bản ghi đối thủ.");
        }
        else
        {
            entity = new CompetitorPrice { OrgId = Org };
            db.CompetitorPrices.Add(entity);
        }

        entity.ItemCode = itemCode;
        entity.CompetitorName = dto.CompetitorName.Trim();
        entity.CompetitorChannel = channel;
        entity.ObservedListPriceVnd = dto.ObservedListPriceVnd;
        entity.ShippingFeeVnd = dto.ShippingFeeVnd;
        entity.ShopVoucherVnd = dto.ShopVoucherVnd;
        entity.EffectiveCompetitorPriceVnd = effectiveComp;
        entity.OurActivePriceVnd = ourPrice;
        entity.FloorPriceVnd = floorPrice;
        entity.PriceGapPct = gapPct;
        entity.PpiIndex = ppi;
        entity.AlertStatus = alert;
        entity.CircuitBreakerTriggered = dumping;
        entity.TrustScore = dto.TrustScore > 0 ? dto.TrustScore : 90;
        entity.SourceUrl = dto.SourceUrl;
        entity.Notes = dto.Notes;
        entity.CapturedAt = DateTime.UtcNow;

        await db.SaveChangesAsync();
        await LogMasterAuditAsync("CompetitorPrice", entity.Id.ToString(), alert, itemCode, $"Cập nhật giá đối thủ {entity.CompetitorName}: {effectiveComp:N0}đ (PPI {ppi})", actor);
        return entity;
    }

    public async Task<CompetitorPrice?> ResolveCompetitorAlertAsync(long id, string? action, string actor)
    {
        if (action is not ("circuit_breaker" or "dismiss")) throw new InvalidOperationException("Cách xử lý cảnh báo không hợp lệ.");
        var cp = await db.CompetitorPrices.FirstOrDefaultAsync(x => x.OrgId == Org && x.Id == id);
        if (cp == null) return null;

        if (action == "circuit_breaker")
        {
            cp.CircuitBreakerTriggered = true;
            cp.AlertStatus = "Normal";
            cp.Notes = $"[Circuit Breaker xác nhận bởi {actor}]: Giữ giá sàn {cp.FloorPriceVnd:N0}đ, không phá giá.";
        }
        else
        {
            cp.AlertStatus = "Normal";
            cp.IsOutlier = true;
            cp.Notes = $"[Bỏ qua outlier bởi {actor}]";
        }
        await db.SaveChangesAsync();
        await LogMasterAuditAsync("CompetitorPrice", cp.Id.ToString(), $"COMPETITOR_{action.ToUpperInvariant()}", cp.ItemCode, cp.Notes ?? action, actor);
        return cp;
    }

    public async Task<bool> DeleteCompetitorAsync(long id, string actor)
    {
        var cp = await db.CompetitorPrices.FirstOrDefaultAsync(x => x.OrgId == Org && x.Id == id);
        if (cp == null) return false;
        db.CompetitorPrices.Remove(cp);
        await db.SaveChangesAsync();
        await LogMasterAuditAsync("CompetitorPrice", id.ToString(), "DELETE_COMPETITOR", cp.ItemCode, $"Xóa dữ liệu đối thủ {cp.CompetitorName}", actor);
        return true;
    }

    // ===== 7. Deal Desk Override Queue =====
    public async Task<PagedResult<PriceOverrideRequest>> ListOverridesAsync(string? status, int page = 1, int pageSize = 15)
    {
        var all = await db.PriceOverrideRequests.AsNoTracking().Where(x => x.OrgId == Org).OrderByDescending(x => x.CreatedAt).ToListAsync();
        if (!string.IsNullOrWhiteSpace(status))
            all = all.Where(x => string.Equals(x.Status, status, StringComparison.OrdinalIgnoreCase)).ToList();
        return Paginate(all, page, pageSize);
    }

    public async Task<PriceOverrideRequest> CreateOverrideAsync(PriceOverrideRequest dto, string actor)
    {
        var item = dto.ItemCode.Trim().ToUpperInvariant();
        var pc = await db.ProductCosts.FirstOrDefaultAsync(c => c.OrgId == Org && c.ItemCode == item);
        var landed = pc?.LandedCostVnd ?? dto.LandedCostSnapshotVnd;
        var vat = pc?.VatRatePct ?? 10m;
        var preTax = Math.Round(dto.RequestedPriceVnd / (1m + vat / 100m), 0);
        var margin = preTax > 0 ? Math.Round((preTax - landed) / preTax * 100m, 2) : 0m;
        var severity = margin < 6m ? "BelowFloor" : margin < 14m ? "BelowTarget" : "AboveTarget";

        var req = new PriceOverrideRequest
        {
            OrgId = Org,
            OverrideCode = $"DD-{DateTime.UtcNow:yyyyMMdd}-{Random.Shared.Next(100, 999)}",
            QuoteRefNo = string.IsNullOrWhiteSpace(dto.QuoteRefNo) ? $"QT-{Random.Shared.Next(1000, 9999)}" : dto.QuoteRefNo.Trim(),
            SourceApp = string.IsNullOrWhiteSpace(dto.SourceApp) ? "MiniSales" : dto.SourceApp,
            CustomerName = dto.CustomerName.Trim(),
            CustomerTierCode = string.IsNullOrWhiteSpace(dto.CustomerTierCode) ? "B2B" : dto.CustomerTierCode,
            ChannelCode = string.IsNullOrWhiteSpace(dto.ChannelCode) ? "B2B" : dto.ChannelCode,
            ItemCode = item,
            Qty = Math.Max(1, dto.Qty),
            StandardPriceVnd = dto.StandardPriceVnd,
            RequestedPriceVnd = dto.RequestedPriceVnd,
            LandedCostSnapshotVnd = landed,
            ProjectedNetMarginPct = margin,
            BreachSeverity = severity,
            ReasonCode = string.IsNullOrWhiteSpace(dto.ReasonCode) ? "COMPETITOR_MATCH" : dto.ReasonCode,
            CompetitorQuoteNote = dto.CompetitorQuoteNote,
            Status = severity == "BelowFloor" ? "PendingL2" : "PendingL1",
            RequestedBy = actor,
            SlaDeadlineAt = DateTime.UtcNow.AddHours(severity == "BelowFloor" ? 8 : 4),
            CreatedAt = DateTime.UtcNow
        };
        db.PriceOverrideRequests.Add(req);
        await db.SaveChangesAsync();
        await LogMasterAuditAsync("PriceOverrideRequest", req.OverrideCode, "CREATE_OVERRIDE", item, $"Yêu cầu Deal Desk {req.OverrideCode}: {dto.RequestedPriceVnd:N0}đ (Margin {margin}%)", actor);
        return req;
    }

    public async Task<PriceOverrideRequest?> DecideOverrideAsync(string overrideCode, bool approve, string note, string actor)
    {
        var req = await db.PriceOverrideRequests.FirstOrDefaultAsync(x => x.OrgId == Org && x.OverrideCode == overrideCode);
        if (req == null) return null;
        if (req.Status is not ("PendingL1" or "PendingL2"))
            throw new InvalidOperationException($"Yêu cầu Deal Desk {overrideCode} đang ở trạng thái '{req.Status}', chỉ được quyết định khi ở trạng thái PendingL1 hoặc PendingL2.");
        req.ApproverId = actor;
        req.DecisionNote = note;
        req.DecidedAt = DateTime.UtcNow;
        if (approve)
        {
            req.Status = "Approved";
            req.OverrideToken = $"OVR-{DateTime.UtcNow:yyyy}-{Guid.NewGuid().ToString("N")[..6].ToUpperInvariant()}";
            req.TokenExpiresAt = DateTime.UtcNow.AddHours(72);
        }
        else
        {
            req.Status = "Rejected";
            req.OverrideToken = null;
            req.TokenExpiresAt = null;
        }
        await db.SaveChangesAsync();
        await LogMasterAuditAsync("PriceOverrideRequest", req.OverrideCode, approve ? "APPROVE_OVERRIDE" : "REJECT_OVERRIDE", req.ItemCode, $"{req.Status}: {note}", actor);
        return req;
    }

    // ===== 8. Organizations =====
    public async Task<PagedResult<object>> ListOrgsAsync(string? search, int page = 1, int pageSize = 15, bool isAdmin = false)
    {
        var query = db.Orgs.AsNoTracking();
        if (!isAdmin)
        {
            query = query.Where(x => x.Id == Org);
        }
        var all = await query.OrderBy(x => x.CreatedAt).ToListAsync();
        if (!string.IsNullOrWhiteSpace(search))
        {
            var s = search.Trim();
            all = all.Where(x => x.Name.Contains(s, StringComparison.OrdinalIgnoreCase)).ToList();
        }
        var projected = all.Select(o => (object)new
        {
            o.Id,
            o.Name,
            maskedApiKey = o.ApiKey.Length > 6 ? $"{o.ApiKey[..4]}••••{o.ApiKey[^4..]}" : "••••",
            o.PlanTier,
            o.IsActive,
            o.CreatedAt
        }).ToList();
        return Paginate(projected, page, pageSize);
    }

    // ===== 9. BI Reports =====
    public async Task<object> GetBiReportsAsync()
    {
        var activeIds = await db.PriceLists.AsNoTracking().Where(l => l.OrgId == Org && l.Status == "Active").Select(l => l.Id).ToListAsync();
        var activeItems = await db.PriceItems.AsNoTracking()
            .Where(i => i.OrgId == Org && activeIds.Contains(i.PriceListId) && i.Tier != "Floor-Guardrail")
            .ToListAsync();
        var allItems = await db.PriceItems.AsNoTracking()
            .Where(i => i.OrgId == Org && i.Tier != "Floor-Guardrail")
            .ToListAsync();
        var costs = (await db.ProductCosts.AsNoTracking().Where(c => c.OrgId == Org).ToListAsync())
            .ToDictionary(c => c.ItemCode, StringComparer.OrdinalIgnoreCase);
        var channels = await db.SalesChannelFees.AsNoTracking().Where(c => c.OrgId == Org && c.IsActive).ToListAsync();
        var competitors = await db.CompetitorPrices.AsNoTracking().Where(c => c.OrgId == Org).ToListAsync();
        var audits = await db.PriceAuditLogs.AsNoTracking().Where(a => a.OrgId == Org).OrderByDescending(a => a.CreatedAt).Take(100).ToListAsync();

        // 1. Margin Distribution by Tier
        var marginByTier = activeItems
            .Where(i => i.NetMarginPct.HasValue)
            .GroupBy(i => i.Tier)
            .Select(g => new
            {
                tier = g.Key,
                skuCount = g.Count(),
                avgNetMarginPct = Math.Round(g.Average(x => x.NetMarginPct!.Value), 2),
                minNetMarginPct = Math.Round(g.Min(x => x.NetMarginPct!.Value), 2),
                maxNetMarginPct = Math.Round(g.Max(x => x.NetMarginPct!.Value), 2),
                avgPriceVnd = Math.Round(g.Average(x => x.Price), 0)
            })
            .OrderByDescending(x => x.avgNetMarginPct)
            .ToList();

        // 2. Margin Distribution by Channel
        var marginByChannel = channels.Select(ch =>
        {
            var matched = activeItems.Where(i =>
                (ch.ChannelCode == "TIKTOK" && i.Tier.Contains("TikTok", StringComparison.OrdinalIgnoreCase)) ||
                (ch.ChannelCode == "SHOPEE" && i.Tier.Contains("Shopee", StringComparison.OrdinalIgnoreCase)) ||
                (ch.ChannelCode == "B2B" && i.Tier.StartsWith("B2B", StringComparison.OrdinalIgnoreCase)) ||
                (ch.ChannelCode == "DEALER" && i.Tier.Equals("Dealer", StringComparison.OrdinalIgnoreCase)) ||
                (ch.ChannelCode == "SHOWROOM" && i.Tier is "Default" or "VIP" or "Showroom-VIP")).ToList();

            var totalFeePct = ch.PlatformCommissionPct + ch.PaymentFeePct + ch.FreeshipXtraPct + ch.VoucherXtraPct + ch.AffiliateDefaultPct + ch.PlatformTaxWithholdingPct;
            var avgMargin = matched.Any(m => m.NetMarginPct.HasValue)
                ? Math.Round(matched.Where(m => m.NetMarginPct.HasValue).Average(m => m.NetMarginPct!.Value), 2)
                : 0m;
            return new
            {
                ch.ChannelCode,
                ch.ChannelName,
                ch.ChannelType,
                skuCount = matched.Count,
                totalFeePct = Math.Round(totalFeePct, 2),
                expectedRtoPct = ch.ExpectedReturnRtoPct,
                avgNetMarginPct = avgMargin
            };
        }).ToList();

        // 3. Health Buckets & Below-Floor Violations (across all PriceLists so Drafts with issues also show!)
        var listCodes = await db.PriceLists.Where(l => l.OrgId == Org).ToDictionaryAsync(l => l.Id, l => new { l.Code, l.Status });
        var healthBuckets = new
        {
            criticalLoss = allItems.Count(i => i.GuardrailStatus == "CriticalLoss" || (i.NetMarginPct.HasValue && i.NetMarginPct < 0)),
            floorBreach = allItems.Count(i => i.GuardrailStatus == "FloorBreach"),
            warning = allItems.Count(i => i.GuardrailStatus == "Warning"),
            healthy = allItems.Count(i => i.GuardrailStatus == "Pass")
        };

        var violations = allItems
            .Where(i => i.GuardrailStatus is "FloorBreach" or "CriticalLoss" or "Warning")
            .OrderBy(i => i.NetMarginPct ?? 0m)
            .Select(i =>
            {
                costs.TryGetValue(i.ItemCode, out var pc);
                listCodes.TryGetValue(i.PriceListId, out var pl);
                return new
                {
                    priceListCode = pl?.Code ?? "-",
                    priceListStatus = pl?.Status ?? "-",
                    i.ItemCode,
                    skuName = pc?.SkuName ?? i.ItemCode,
                    i.Tier,
                    priceVnd = i.Price,
                    landedCostVnd = i.LandedCostSnapshot ?? pc?.LandedCostVnd ?? 0m,
                    floorPriceVnd = i.FloorPriceVnd ?? 0m,
                    netMarginPct = i.NetMarginPct ?? 0m,
                    i.GuardrailStatus
                };
            })
            .ToList();

        // 4. Competitor PPI Summary
        var ppiRows = competitors.Select(c => new
        {
            c.ItemCode,
            c.CompetitorName,
            c.CompetitorChannel,
            c.EffectiveCompetitorPriceVnd,
            c.OurActivePriceVnd,
            c.FloorPriceVnd,
            c.PriceGapPct,
            c.PpiIndex,
            c.AlertStatus,
            c.CircuitBreakerTriggered
        }).ToList();

        return new
        {
            marginByTier,
            marginByChannel,
            healthBuckets,
            violations,
            ppiRows,
            auditLogs = audits
        };
    }

    public async Task<PagedResult<PriceAuditLog>> ListAuditLogsAsync(string? search, int page = 1, int pageSize = 15)
    {
        var all = await db.PriceAuditLogs.AsNoTracking().Where(x => x.OrgId == Org).OrderByDescending(x => x.CreatedAt).ToListAsync();
        if (!string.IsNullOrWhiteSpace(search))
        {
            var s = search.Trim();
            all = all.Where(x => (x.EntityId ?? "").Contains(s, StringComparison.OrdinalIgnoreCase)
                || (x.ItemCode ?? "").Contains(s, StringComparison.OrdinalIgnoreCase)
                || (x.PriceListCode ?? "").Contains(s, StringComparison.OrdinalIgnoreCase)
                || x.Action.Contains(s, StringComparison.OrdinalIgnoreCase)
                || x.ActorId.Contains(s, StringComparison.OrdinalIgnoreCase)
                || x.Reason.Contains(s, StringComparison.OrdinalIgnoreCase)).ToList();
        }
        return Paginate(all, page, pageSize);
    }

    private async Task LogMasterAuditAsync(string entity, string entityId, string action, string? itemCode, string reason, string actor)
    {
        db.PriceAuditLogs.Add(new PriceAuditLog
        {
            OrgId = Org,
            EntityName = entity,
            EntityId = entityId,
            Action = action,
            ItemCode = itemCode,
            ActorId = actor,
            ActorRole = "PricingAdmin",
            Reason = reason,
            CreatedAt = DateTime.UtcNow
        });
        await db.SaveChangesAsync();
    }
}
