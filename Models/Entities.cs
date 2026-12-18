namespace MiniPricing.Models;

public sealed class Org
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Name { get; set; } = "";
    public string ApiKey { get; set; } = "";
    public string PlanTier { get; set; } = "Enterprise";
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>Bảng giá đa tầng theo hiệu lực & phạm vi kênh/hạng.
/// Vòng đời: Draft → MarginSimulated → PendingApproval → Active / Scheduled → Expired / Archived (hoặc Rejected / Suspended).</summary>
public sealed class PriceList
{
    public long Id { get; set; }
    public Guid OrgId { get; set; }
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string ListType { get; set; } = "Base";          // Base / Channel / Tier / Promo / Contract
    public string? ChannelCode { get; set; }                // null = Toàn hệ thống; hoặc TIKTOK / SHOPEE / SHOWROOM / B2B / DEALER
    public string? CustomerTierCode { get; set; }           // null = Mọi hạng; hoặc Default / Dealer / VIP / B2B
    public string RegionCode { get; set; } = "VN-ALL";
    public string Currency { get; set; } = "VND";
    public bool TaxIncluded { get; set; } = true;
    public int Priority { get; set; } = 100;
    public DateTime EffectiveFrom { get; set; }
    public DateTime? EffectiveTo { get; set; }
    public string Status { get; set; } = "Draft";
    public int VersionNo { get; set; } = 1;
    public string? ParentPriceListCode { get; set; }
    public string CreatedBy { get; set; } = "system";
    public string? SubmittedBy { get; set; }
    public DateTime? SubmittedAt { get; set; }
    public string? ApprovedBy { get; set; }
    public DateTime? ApprovedAt { get; set; }
    public string? Notes { get; set; }
    public string? SimulationSummaryJson { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>Dòng đơn giá chi tiết: SKU + Hạng + ĐVT + Bậc MOQ → Giá bán & Biên lợi nhuận.</summary>
public sealed class PriceItem
{
    public long Id { get; set; }
    public Guid OrgId { get; set; }
    public long PriceListId { get; set; }
    public string ItemCode { get; set; } = "";
    public string Tier { get; set; } = "Default";
    public decimal Price { get; set; }
    public string UomCode { get; set; } = "CAI";
    public int MinQty { get; set; } = 1;
    public int? MaxQty { get; set; }
    public string PricingStrategy { get; set; } = "Fixed";
    public decimal ListPrice { get; set; }
    public decimal DiscountPct { get; set; }
    public decimal? LandedCostSnapshot { get; set; }
    public decimal? ChannelBreakEvenVnd { get; set; }
    public decimal? NetMarginPct { get; set; }
    public decimal? FloorPriceVnd { get; set; }
    public string GuardrailStatus { get; set; } = "Unknown"; // Pass / Warning / FloorBreach / CriticalLoss / Unknown
}

/// <summary>Danh mục SKU & Giá vốn chuẩn (Landed Cost Base).</summary>
public sealed class ProductCost
{
    public long Id { get; set; }
    public Guid OrgId { get; set; }
    public string ItemCode { get; set; } = "";
    public string SkuName { get; set; } = "";
    public string CategoryCode { get; set; } = "GENERAL";
    public string Brand { get; set; } = "";
    public string BaseUom { get; set; } = "CAI";
    public string CostingMethod { get; set; } = "WeightedAvg"; // WeightedAvg / FIFO / Standard
    public decimal BaseCostVnd { get; set; }
    public decimal InboundFreightVnd { get; set; }
    public decimal ImportDutyPct { get; set; }
    public decimal LandedCostVnd { get; set; }
    public decimal VatRatePct { get; set; } = 10m;
    public string TaxCode { get; set; } = "VAT10";
    public int AgingDays { get; set; }
    public string CostSourceApp { get; set; } = "MiniWMS";
    public string? ImageUrl { get; set; }
    public string? VideoUrl { get; set; }
    public string? PdfUrl { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public bool IsActive { get; set; } = true;
}

/// <summary>Danh mục Hạng khách hàng & Hạn mức công nợ.</summary>
public sealed class CustomerTier
{
    public long Id { get; set; }
    public Guid OrgId { get; set; }
    public string TierCode { get; set; } = "";
    public string TierName { get; set; } = "";
    public string TierGroup { get; set; } = "Retail";       // Retail / B2B / Dealer / Showroom / VIP / Marketplace
    public decimal DefaultDiscountPct { get; set; }
    public int CreditTermDays { get; set; }
    public decimal MinQuarterlyQuotaVnd { get; set; }
    public string? FallbackTierCode { get; set; } = "Default";
    public bool AllowDealDeskOverride { get; set; } = true;
    public decimal MaxOverridePct { get; set; } = 10m;
    public int Priority { get; set; } = 100;
    public bool IsActive { get; set; } = true;
}

/// <summary>Bậc số lượng MOQ & Chiết khấu theo sản lượng.</summary>
public sealed class VolumeBracket
{
    public long Id { get; set; }
    public Guid OrgId { get; set; }
    public string BracketCode { get; set; } = "";
    public string BracketName { get; set; } = "";
    public string? ChannelCode { get; set; }
    public string? TierCode { get; set; }
    public int MinQty { get; set; } = 1;
    public int? MaxQty { get; set; }
    public decimal ExtraDiscountPct { get; set; }
    public int Priority { get; set; } = 100;
    public bool IsActive { get; set; } = true;
}

/// <summary>Kênh bán & Biểu phí sàn TMĐT / Showroom / B2B 2026.</summary>
public sealed class SalesChannelFee
{
    public long Id { get; set; }
    public Guid OrgId { get; set; }
    public string ChannelCode { get; set; } = "";
    public string ChannelName { get; set; } = "";
    public string ChannelType { get; set; } = "Marketplace"; // Marketplace / B2B / Showroom / POS / Dealer
    public decimal PlatformCommissionPct { get; set; }
    public decimal PaymentFeePct { get; set; }
    public decimal FreeshipXtraPct { get; set; }
    public decimal VoucherXtraPct { get; set; }
    public decimal PiShipFixedVnd { get; set; }
    public decimal AffiliateDefaultPct { get; set; }
    public decimal ExpectedReturnRtoPct { get; set; }
    public decimal ReturnLogisticsCostVnd { get; set; }
    public decimal PackagingCostVnd { get; set; }
    public decimal PlatformTaxWithholdingPct { get; set; }
    public DateTime EffectiveFrom { get; set; } = DateTime.Today;
    public DateTime? EffectiveTo { get; set; }
    public bool IsActive { get; set; } = true;
}

/// <summary>Ngưỡng bảo vệ biên lợi nhuận (Margin Floor Guardrail).</summary>
public sealed class MarginGuardrail
{
    public long Id { get; set; }
    public Guid OrgId { get; set; }
    public string RuleCode { get; set; } = "";
    public string ScopeType { get; set; } = "Global";       // Global / Category / Brand / Channel / SKU
    public string ScopeValue { get; set; } = "*";
    public string? ChannelCode { get; set; }
    public decimal MinFloorMarginPct { get; set; } = 8m;
    public decimal WarningMarginPct { get; set; } = 14m;
    public decimal TargetMarginPct { get; set; } = 22m;
    public decimal MaxDiscountFromMsrpPct { get; set; } = 30m;
    public bool HardBlockBelowFloor { get; set; } = true;
    public decimal RequireL1BelowPct { get; set; } = 14m;
    public decimal RequireL2BelowPct { get; set; } = 8m;
    public bool AutoFreezeOnBreach { get; set; } = false;
    public bool IsActive { get; set; } = true;
}

/// <summary>Quy tắc Thuế GTGT & Tuân thủ TT78 2026.</summary>
public sealed class TaxRule
{
    public long Id { get; set; }
    public Guid OrgId { get; set; }
    public string TaxCode { get; set; } = "";
    public string TaxName { get; set; } = "";
    public decimal VatRatePct { get; set; } = 10m;
    public bool IsVatReduction2026 { get; set; }
    public string LegalReferenceNo { get; set; } = "";
    public string ApplicableSector { get; set; } = "";
    public string PriceDisplayMode { get; set; } = "TaxInclusive"; // TaxInclusive / TaxExclusive
    public DateTime EffectiveFrom { get; set; } = DateTime.Today;
    public DateTime? EffectiveTo { get; set; }
    public bool IsActive { get; set; } = true;
}

/// <summary>Chiến dịch Khuyến mãi, Combo & Rebate cuối kỳ.</summary>
public sealed class PromotionCampaign
{
    public long Id { get; set; }
    public Guid OrgId { get; set; }
    public string PromoCode { get; set; } = "";
    public string PromoName { get; set; } = "";
    public string PromoType { get; set; } = "FlashSale"; // FlashSale / BundleCombo / TieredRebate / Voucher
    public string ChannelCode { get; set; } = "ALL";
    public string StackableGroup { get; set; } = "EXCLUSIVE";
    public bool IsStackable { get; set; }
    public string DiscountType { get; set; } = "Pct";    // Pct / FixedVnd
    public decimal DiscountValue { get; set; }
    public decimal MinOrderValueVnd { get; set; }
    public decimal BudgetCapVnd { get; set; }
    public decimal BurnedBudgetVnd { get; set; }
    public string? GovNotificationNo { get; set; }
    public DateTime StartAt { get; set; } = DateTime.Today;
    public DateTime EndAt { get; set; } = DateTime.Today.AddDays(30);
    public string ApprovalStatus { get; set; } = "Approved";
    public bool IsActive { get; set; } = true;
}

/// <summary>Đối chiếu Giá Đối thủ & Hàng đợi Cảnh báo Chiến tranh giá.</summary>
public sealed class CompetitorPrice
{
    public long Id { get; set; }
    public Guid OrgId { get; set; }
    public string ItemCode { get; set; } = "";
    public string CompetitorName { get; set; } = "";
    public string CompetitorChannel { get; set; } = "SHOPEE";
    public decimal ObservedListPriceVnd { get; set; }
    public decimal ShippingFeeVnd { get; set; }
    public decimal ShopVoucherVnd { get; set; }
    public decimal EffectiveCompetitorPriceVnd { get; set; }
    public decimal OurActivePriceVnd { get; set; }
    public decimal FloorPriceVnd { get; set; }
    public decimal PriceGapPct { get; set; }
    public decimal PpiIndex { get; set; } = 100m;
    public string AlertStatus { get; set; } = "Normal"; // Normal / UndercutOpportunity / PriceWarAlert / CompetitorDumping
    public bool CircuitBreakerTriggered { get; set; }
    public int TrustScore { get; set; } = 90;
    public string? SourceUrl { get; set; }
    public DateTime CapturedAt { get; set; } = DateTime.UtcNow;
    public string? Notes { get; set; }
    public bool IsOutlier { get; set; }
}

/// <summary>Đề nghị Ngoại lệ Giá — Deal Desk Override Request.</summary>
public sealed class PriceOverrideRequest
{
    public long Id { get; set; }
    public Guid OrgId { get; set; }
    public string OverrideCode { get; set; } = "";
    public string QuoteRefNo { get; set; } = "";
    public string SourceApp { get; set; } = "MiniSales";
    public string CustomerName { get; set; } = "";
    public string CustomerTierCode { get; set; } = "B2B";
    public string ChannelCode { get; set; } = "B2B";
    public string ItemCode { get; set; } = "";
    public int Qty { get; set; } = 1;
    public decimal StandardPriceVnd { get; set; }
    public decimal RequestedPriceVnd { get; set; }
    public decimal LandedCostSnapshotVnd { get; set; }
    public decimal ProjectedNetMarginPct { get; set; }
    public string BreachSeverity { get; set; } = "BelowTarget"; // AboveTarget / BelowTarget / BelowFloor
    public string ReasonCode { get; set; } = "";
    public string? CompetitorQuoteNote { get; set; }
    public string Status { get; set; } = "PendingL1"; // PendingL1 / PendingL2 / Approved / Rejected / Expired
    public string RequestedBy { get; set; } = "sales@minipricing.local";
    public string? ApproverId { get; set; }
    public DateTime SlaDeadlineAt { get; set; } = DateTime.UtcNow.AddHours(4);
    public string? OverrideToken { get; set; }
    public DateTime? TokenExpiresAt { get; set; }
    public string? DecisionNote { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? DecidedAt { get; set; }
}

/// <summary>Nhật ký kiểm toán biến động giá & phê duyệt bất biến.</summary>
public sealed class PriceAuditLog
{
    public long Id { get; set; }
    public Guid OrgId { get; set; }
    public string EntityName { get; set; } = "PriceList";
    public string EntityId { get; set; } = "";
    public string? PriceListCode { get; set; }
    public string Action { get; set; } = "";
    public string? ItemCode { get; set; }
    public string? ChannelCode { get; set; }
    public string? Tier { get; set; }
    public decimal? OldPriceVnd { get; set; }
    public decimal? NewPriceVnd { get; set; }
    public decimal? DeltaPct { get; set; }
    public string? OldValueJson { get; set; }
    public string? NewValueJson { get; set; }
    public string ActorId { get; set; } = "system";
    public string ActorRole { get; set; } = "PricingAdmin";
    public string Reason { get; set; } = "";
    public string? CorrelationId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>Kịch bản mô phỏng giá đa chiều & độ co giãn cầu (Elasticity Scenario).</summary>
public sealed class PriceScenario
{
    public long Id { get; set; }
    public Guid OrgId { get; set; }
    public string ScenarioCode { get; set; } = "";
    public string ScenarioName { get; set; } = "";
    public string ItemCode { get; set; } = "";
    public string ChannelCode { get; set; } = "TIKTOK";
    public string CustomerTierCode { get; set; } = "Retail-TikTok";
    public int Qty { get; set; } = 1;
    public decimal BasePriceVnd { get; set; }
    public int BaseUnitVolume { get; set; } = 100;
    public decimal PriceElasticityCoeff { get; set; } = -1.4m;
    public decimal SimulatedPriceVnd { get; set; }
    public int ProjectedVolume { get; set; }
    public decimal ProjectedRevenueVnd { get; set; }
    public decimal ProjectedGrossProfitVnd { get; set; }
    public decimal NetMarginPct { get; set; }
    public string GuardrailVerdict { get; set; } = "PASS";
    public string? Note { get; set; }
    public string CreatedBy { get; set; } = "pricing@minipricing.vn";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>Quy tắc Tái định giá Tự động có Cầu chì Bảo vệ (Dynamic Repricing Rule).</summary>
public sealed class DynamicPricingRule
{
    public long Id { get; set; }
    public Guid OrgId { get; set; }
    public string RuleCode { get; set; } = "";
    public string RuleName { get; set; } = "";
    public string TargetChannelCode { get; set; } = "SHOPEE";
    public string TargetCategoryCode { get; set; } = "ECOM";
    public string FormulaType { get; set; } = "CompetitorUndercut"; // CompetitorUndercut | TargetMargin | CostPlus | Clearance
    public decimal FormulaParamPct { get; set; } = -1.0m;
    public decimal FormulaFixedVnd { get; set; } = -1_000m;
    public string RoundingRuleCode { get; set; } = "EndWith900"; // Nearest1000 | EndWith900 | EndWith9000
    public decimal MaxDailyChangePct { get; set; } = 15.0m;
    public bool MinFloorRespect { get; set; } = true;
    public int Priority { get; set; } = 100;
    public long HitCount { get; set; }
    public DateTime? LastExecutedAt { get; set; }
    public bool IsActive { get; set; } = true;
}

/// <summary>Hàng đợi đồng bộ bảng giá Outbox sang MiniSales, DropshipOpsVN, MiniShowroom, QinvoiceLite.</summary>
public sealed class PriceSyncOutbox
{
    public long Id { get; set; }
    public Guid OrgId { get; set; }
    public string OutboxCode { get; set; } = "";
    public string EventType { get; set; } = "PriceListActivated";
    public string PriceListCode { get; set; } = "";
    public string TargetApp { get; set; } = "DropshipOpsVN";
    public string PayloadJson { get; set; } = "{}";
    public string Status { get; set; } = "Acked"; // Queued | Acked | RetryBackoff | DeadLetter
    public int RetryCount { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? DispatchedAt { get; set; }
}

/// <summary>Ma trận Phê duyệt Deal Desk & SLA leo thang theo biên lợi nhuận.</summary>
public sealed class ApprovalMatrixRule
{
    public long Id { get; set; }
    public Guid OrgId { get; set; }
    public string MatrixCode { get; set; } = "";
    public string ScopeChannel { get; set; } = "ALL";
    public decimal MinMarginPct { get; set; }
    public decimal MaxMarginPct { get; set; }
    public decimal MaxDiscountPct { get; set; }
    public string RequiredLevel { get; set; } = "L1_ChannelSalesManager"; // AutoApprove | L1_ChannelSalesManager | L2_FinanceDirector | CEO_Board
    public int SlaHours { get; set; } = 4;
    public string AutoEscalateToLevel { get; set; } = "L2_FinanceDirector";
    public bool IsActive { get; set; } = true;
}
