using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using MiniPricing.Models;

namespace MiniPricing.Data;

public static class SeedingCoordinator
{
    private static readonly System.Collections.Concurrent.ConcurrentDictionary<string, Lazy<Task>> _tasks = new(StringComparer.OrdinalIgnoreCase);

    public static Task StartOrGetSeedTask(IServiceProvider rootServices)
    {
        string key;
        using (var probeScope = rootServices.CreateScope())
        {
            var probeDb = probeScope.ServiceProvider.GetRequiredService<AppDbContext>();
            key = probeDb.Database.GetConnectionString() ?? "default";
        }

        var lazy = _tasks.GetOrAdd(key, _ => new Lazy<Task>(() => Task.Run(async () =>
        {
            using var scope = rootServices.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            await Seeder.SeedAsync(db);
        })));
        return lazy.Value;
    }

    public static Task WaitUntilSeededAsync(IServiceProvider rootServices)
    {
        return StartOrGetSeedTask(rootServices);
    }
}

public sealed class SeedHostedService(IServiceProvider services, ILogger<SeedHostedService> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            await SeedingCoordinator.StartOrGetSeedTask(services);
            log.LogInformation("Background seeding completed cleanly.");
        }
        catch (Exception ex)
        {
            log.LogError(ex, "Background seeding failed.");
        }
    }
}

public static class Seeder
{
    public static async Task EnsureSchemaAsync(AppDbContext db)
    {
        await db.Database.EnsureCreatedAsync();

        var isPg = db.Database.ProviderName?.Contains("Npgsql", StringComparison.OrdinalIgnoreCase) == true;
        if (isPg)
        {
            string[] pgStatements =
            {
                """ALTER TABLE "Orgs" ADD COLUMN IF NOT EXISTS "PlanTier" text NOT NULL DEFAULT 'Enterprise';""",
                """ALTER TABLE "Orgs" ADD COLUMN IF NOT EXISTS "IsActive" boolean NOT NULL DEFAULT true;""",
                """ALTER TABLE "PriceLists" ADD COLUMN IF NOT EXISTS "ListType" text NOT NULL DEFAULT 'Base';""",
                """ALTER TABLE "PriceLists" ADD COLUMN IF NOT EXISTS "ChannelCode" text NULL;""",
                """ALTER TABLE "PriceLists" ADD COLUMN IF NOT EXISTS "CustomerTierCode" text NULL;""",
                """ALTER TABLE "PriceLists" ADD COLUMN IF NOT EXISTS "RegionCode" text NOT NULL DEFAULT 'VN-ALL';""",
                """ALTER TABLE "PriceLists" ADD COLUMN IF NOT EXISTS "Currency" text NOT NULL DEFAULT 'VND';""",
                """ALTER TABLE "PriceLists" ADD COLUMN IF NOT EXISTS "TaxIncluded" boolean NOT NULL DEFAULT true;""",
                """ALTER TABLE "PriceLists" ADD COLUMN IF NOT EXISTS "Priority" integer NOT NULL DEFAULT 100;""",
                """ALTER TABLE "PriceLists" ADD COLUMN IF NOT EXISTS "VersionNo" integer NOT NULL DEFAULT 1;""",
                """ALTER TABLE "PriceLists" ADD COLUMN IF NOT EXISTS "ParentPriceListCode" text NULL;""",
                """ALTER TABLE "PriceLists" ADD COLUMN IF NOT EXISTS "CreatedBy" text NOT NULL DEFAULT 'system';""",
                """ALTER TABLE "PriceLists" ADD COLUMN IF NOT EXISTS "SubmittedBy" text NULL;""",
                """ALTER TABLE "PriceLists" ADD COLUMN IF NOT EXISTS "SubmittedAt" timestamp without time zone NULL;""",
                """ALTER TABLE "PriceLists" ADD COLUMN IF NOT EXISTS "ApprovedBy" text NULL;""",
                """ALTER TABLE "PriceLists" ADD COLUMN IF NOT EXISTS "ApprovedAt" timestamp without time zone NULL;""",
                """ALTER TABLE "PriceLists" ADD COLUMN IF NOT EXISTS "Notes" text NULL;""",
                """ALTER TABLE "PriceLists" ADD COLUMN IF NOT EXISTS "SimulationSummaryJson" text NULL;""",
                """ALTER TABLE "PriceItems" ADD COLUMN IF NOT EXISTS "UomCode" text NOT NULL DEFAULT 'CAI';""",
                """ALTER TABLE "PriceItems" ADD COLUMN IF NOT EXISTS "MinQty" integer NOT NULL DEFAULT 1;""",
                """ALTER TABLE "PriceItems" ADD COLUMN IF NOT EXISTS "MaxQty" integer NULL;""",
                """ALTER TABLE "PriceItems" ADD COLUMN IF NOT EXISTS "PricingStrategy" text NOT NULL DEFAULT 'Fixed';""",
                """ALTER TABLE "PriceItems" ADD COLUMN IF NOT EXISTS "ListPrice" numeric NOT NULL DEFAULT 0;""",
                """ALTER TABLE "PriceItems" ADD COLUMN IF NOT EXISTS "DiscountPct" numeric NOT NULL DEFAULT 0;""",
                """ALTER TABLE "PriceItems" ADD COLUMN IF NOT EXISTS "LandedCostSnapshot" numeric NULL;""",
                """ALTER TABLE "PriceItems" ADD COLUMN IF NOT EXISTS "ChannelBreakEvenVnd" numeric NULL;""",
                """ALTER TABLE "PriceItems" ADD COLUMN IF NOT EXISTS "NetMarginPct" numeric NULL;""",
                """ALTER TABLE "PriceItems" ADD COLUMN IF NOT EXISTS "FloorPriceVnd" numeric NULL;""",
                """ALTER TABLE "PriceItems" ADD COLUMN IF NOT EXISTS "GuardrailStatus" text NOT NULL DEFAULT 'Unknown';""",
                """CREATE TABLE IF NOT EXISTS "ProductCosts" ("Id" bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, "OrgId" uuid NOT NULL, "ItemCode" text NOT NULL, "SkuName" text NOT NULL, "CategoryCode" text NOT NULL, "Brand" text NOT NULL, "BaseUom" text NOT NULL, "CostingMethod" text NOT NULL, "BaseCostVnd" numeric NOT NULL, "InboundFreightVnd" numeric NOT NULL, "ImportDutyPct" numeric NOT NULL, "LandedCostVnd" numeric NOT NULL, "VatRatePct" numeric NOT NULL, "TaxCode" text NOT NULL, "AgingDays" integer NOT NULL, "CostSourceApp" text NOT NULL, "UpdatedAt" timestamp without time zone NOT NULL, "IsActive" boolean NOT NULL);""",
                """CREATE TABLE IF NOT EXISTS "CustomerTiers" ("Id" bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, "OrgId" uuid NOT NULL, "TierCode" text NOT NULL, "TierName" text NOT NULL, "TierGroup" text NOT NULL, "DefaultDiscountPct" numeric NOT NULL, "CreditTermDays" integer NOT NULL, "MinQuarterlyQuotaVnd" numeric NOT NULL, "FallbackTierCode" text NULL, "AllowDealDeskOverride" boolean NOT NULL, "MaxOverridePct" numeric NOT NULL, "Priority" integer NOT NULL, "IsActive" boolean NOT NULL);""",
                """CREATE TABLE IF NOT EXISTS "VolumeBrackets" ("Id" bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, "OrgId" uuid NOT NULL, "BracketCode" text NOT NULL, "BracketName" text NOT NULL, "ChannelCode" text NULL, "TierCode" text NULL, "MinQty" integer NOT NULL, "MaxQty" integer NULL, "ExtraDiscountPct" numeric NOT NULL, "Priority" integer NOT NULL, "IsActive" boolean NOT NULL);""",
                """CREATE TABLE IF NOT EXISTS "SalesChannelFees" ("Id" bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, "OrgId" uuid NOT NULL, "ChannelCode" text NOT NULL, "ChannelName" text NOT NULL, "ChannelType" text NOT NULL, "PlatformCommissionPct" numeric NOT NULL, "PaymentFeePct" numeric NOT NULL, "FreeshipXtraPct" numeric NOT NULL, "VoucherXtraPct" numeric NOT NULL, "PiShipFixedVnd" numeric NOT NULL, "AffiliateDefaultPct" numeric NOT NULL, "ExpectedReturnRtoPct" numeric NOT NULL, "ReturnLogisticsCostVnd" numeric NOT NULL, "PackagingCostVnd" numeric NOT NULL, "PlatformTaxWithholdingPct" numeric NOT NULL, "EffectiveFrom" timestamp without time zone NOT NULL, "EffectiveTo" timestamp without time zone NULL, "IsActive" boolean NOT NULL);""",
                """CREATE TABLE IF NOT EXISTS "MarginGuardrails" ("Id" bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, "OrgId" uuid NOT NULL, "RuleCode" text NOT NULL, "ScopeType" text NOT NULL, "ScopeValue" text NOT NULL, "ChannelCode" text NULL, "MinFloorMarginPct" numeric NOT NULL, "WarningMarginPct" numeric NOT NULL, "TargetMarginPct" numeric NOT NULL, "MaxDiscountFromMsrpPct" numeric NOT NULL, "HardBlockBelowFloor" boolean NOT NULL, "RequireL1BelowPct" numeric NOT NULL, "RequireL2BelowPct" numeric NOT NULL, "AutoFreezeOnBreach" boolean NOT NULL, "IsActive" boolean NOT NULL);""",
                """CREATE TABLE IF NOT EXISTS "TaxRules" ("Id" bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, "OrgId" uuid NOT NULL, "TaxCode" text NOT NULL, "TaxName" text NOT NULL, "VatRatePct" numeric NOT NULL, "IsVatReduction2026" boolean NOT NULL, "LegalReferenceNo" text NOT NULL, "ApplicableSector" text NOT NULL, "PriceDisplayMode" text NOT NULL, "EffectiveFrom" timestamp without time zone NOT NULL, "EffectiveTo" timestamp without time zone NULL, "IsActive" boolean NOT NULL);""",
                """CREATE TABLE IF NOT EXISTS "PromotionCampaigns" ("Id" bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, "OrgId" uuid NOT NULL, "PromoCode" text NOT NULL, "PromoName" text NOT NULL, "PromoType" text NOT NULL, "ChannelCode" text NOT NULL, "StackableGroup" text NOT NULL, "IsStackable" boolean NOT NULL, "DiscountType" text NOT NULL, "DiscountValue" numeric NOT NULL, "MinOrderValueVnd" numeric NOT NULL, "BudgetCapVnd" numeric NOT NULL, "BurnedBudgetVnd" numeric NOT NULL, "GovNotificationNo" text NULL, "StartAt" timestamp without time zone NOT NULL, "EndAt" timestamp without time zone NOT NULL, "ApprovalStatus" text NOT NULL, "IsActive" boolean NOT NULL);""",
                """CREATE TABLE IF NOT EXISTS "CompetitorPrices" ("Id" bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, "OrgId" uuid NOT NULL, "ItemCode" text NOT NULL, "CompetitorName" text NOT NULL, "CompetitorChannel" text NOT NULL, "ObservedListPriceVnd" numeric NOT NULL, "ShippingFeeVnd" numeric NOT NULL, "ShopVoucherVnd" numeric NOT NULL, "EffectiveCompetitorPriceVnd" numeric NOT NULL, "OurActivePriceVnd" numeric NOT NULL, "FloorPriceVnd" numeric NOT NULL, "PriceGapPct" numeric NOT NULL, "PpiIndex" numeric NOT NULL, "AlertStatus" text NOT NULL, "CircuitBreakerTriggered" boolean NOT NULL, "TrustScore" integer NOT NULL, "SourceUrl" text NULL, "CapturedAt" timestamp without time zone NOT NULL, "Notes" text NULL, "IsOutlier" boolean NOT NULL);""",
                """CREATE TABLE IF NOT EXISTS "PriceOverrideRequests" ("Id" bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, "OrgId" uuid NOT NULL, "OverrideCode" text NOT NULL, "QuoteRefNo" text NOT NULL, "SourceApp" text NOT NULL, "CustomerName" text NOT NULL, "CustomerTierCode" text NOT NULL, "ChannelCode" text NOT NULL, "ItemCode" text NOT NULL, "Qty" integer NOT NULL, "StandardPriceVnd" numeric NOT NULL, "RequestedPriceVnd" numeric NOT NULL, "LandedCostSnapshotVnd" numeric NOT NULL, "ProjectedNetMarginPct" numeric NOT NULL, "BreachSeverity" text NOT NULL, "ReasonCode" text NOT NULL, "CompetitorQuoteNote" text NULL, "Status" text NOT NULL, "RequestedBy" text NOT NULL, "ApproverId" text NULL, "SlaDeadlineAt" timestamp without time zone NOT NULL, "OverrideToken" text NULL, "TokenExpiresAt" timestamp without time zone NULL, "DecisionNote" text NULL, "CreatedAt" timestamp without time zone NOT NULL, "DecidedAt" timestamp without time zone NULL);""",
                """CREATE TABLE IF NOT EXISTS "PriceAuditLogs" ("Id" bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, "OrgId" uuid NOT NULL, "EntityName" text NOT NULL, "EntityId" text NOT NULL, "PriceListCode" text NULL, "Action" text NOT NULL, "ItemCode" text NULL, "ChannelCode" text NULL, "Tier" text NULL, "OldPriceVnd" numeric NULL, "NewPriceVnd" numeric NULL, "DeltaPct" numeric NULL, "OldValueJson" text NULL, "NewValueJson" text NULL, "ActorId" text NOT NULL, "ActorRole" text NOT NULL, "Reason" text NOT NULL, "CorrelationId" text NULL, "CreatedAt" timestamp without time zone NOT NULL);"""
            };
            foreach (var sql in pgStatements)
            {
                await db.Database.ExecuteSqlRawAsync(sql);
            }
        }
        else
        {
            // SQLite safe additive columns for existing local DBs
            await EnsureSqliteColumnAsync(db, "Orgs", "PlanTier", "TEXT NOT NULL DEFAULT 'Enterprise'");
            await EnsureSqliteColumnAsync(db, "Orgs", "IsActive", "INTEGER NOT NULL DEFAULT 1");
            await EnsureSqliteColumnAsync(db, "PriceLists", "ListType", "TEXT NOT NULL DEFAULT 'Base'");
            await EnsureSqliteColumnAsync(db, "PriceLists", "ChannelCode", "TEXT NULL");
            await EnsureSqliteColumnAsync(db, "PriceLists", "CustomerTierCode", "TEXT NULL");
            await EnsureSqliteColumnAsync(db, "PriceLists", "RegionCode", "TEXT NOT NULL DEFAULT 'VN-ALL'");
            await EnsureSqliteColumnAsync(db, "PriceLists", "Currency", "TEXT NOT NULL DEFAULT 'VND'");
            await EnsureSqliteColumnAsync(db, "PriceLists", "TaxIncluded", "INTEGER NOT NULL DEFAULT 1");
            await EnsureSqliteColumnAsync(db, "PriceLists", "Priority", "INTEGER NOT NULL DEFAULT 100");
            await EnsureSqliteColumnAsync(db, "PriceLists", "VersionNo", "INTEGER NOT NULL DEFAULT 1");
            await EnsureSqliteColumnAsync(db, "PriceLists", "ParentPriceListCode", "TEXT NULL");
            await EnsureSqliteColumnAsync(db, "PriceLists", "CreatedBy", "TEXT NOT NULL DEFAULT 'system'");
            await EnsureSqliteColumnAsync(db, "PriceLists", "SubmittedBy", "TEXT NULL");
            await EnsureSqliteColumnAsync(db, "PriceLists", "SubmittedAt", "TEXT NULL");
            await EnsureSqliteColumnAsync(db, "PriceLists", "ApprovedBy", "TEXT NULL");
            await EnsureSqliteColumnAsync(db, "PriceLists", "ApprovedAt", "TEXT NULL");
            await EnsureSqliteColumnAsync(db, "PriceLists", "Notes", "TEXT NULL");
            await EnsureSqliteColumnAsync(db, "PriceLists", "SimulationSummaryJson", "TEXT NULL");
            await EnsureSqliteColumnAsync(db, "PriceItems", "UomCode", "TEXT NOT NULL DEFAULT 'CAI'");
            await EnsureSqliteColumnAsync(db, "PriceItems", "MinQty", "INTEGER NOT NULL DEFAULT 1");
            await EnsureSqliteColumnAsync(db, "PriceItems", "MaxQty", "INTEGER NULL");
            await EnsureSqliteColumnAsync(db, "PriceItems", "PricingStrategy", "TEXT NOT NULL DEFAULT 'Fixed'");
            await EnsureSqliteColumnAsync(db, "PriceItems", "ListPrice", "TEXT NOT NULL DEFAULT '0'");
            await EnsureSqliteColumnAsync(db, "PriceItems", "DiscountPct", "TEXT NOT NULL DEFAULT '0'");
            await EnsureSqliteColumnAsync(db, "PriceItems", "LandedCostSnapshot", "TEXT NULL");
            await EnsureSqliteColumnAsync(db, "PriceItems", "ChannelBreakEvenVnd", "TEXT NULL");
            await EnsureSqliteColumnAsync(db, "PriceItems", "NetMarginPct", "TEXT NULL");
            await EnsureSqliteColumnAsync(db, "PriceItems", "FloorPriceVnd", "TEXT NULL");
            await EnsureSqliteColumnAsync(db, "PriceItems", "GuardrailStatus", "TEXT NOT NULL DEFAULT 'Unknown'");
            string[] sqliteTables =
            {
                """CREATE TABLE IF NOT EXISTS "ProductCosts" ("Id" INTEGER NOT NULL CONSTRAINT "PK_ProductCosts" PRIMARY KEY AUTOINCREMENT, "OrgId" TEXT NOT NULL, "ItemCode" TEXT NOT NULL, "SkuName" TEXT NOT NULL, "CategoryCode" TEXT NOT NULL, "Brand" TEXT NOT NULL, "BaseUom" TEXT NOT NULL, "CostingMethod" TEXT NOT NULL, "BaseCostVnd" TEXT NOT NULL, "InboundFreightVnd" TEXT NOT NULL, "ImportDutyPct" TEXT NOT NULL, "LandedCostVnd" TEXT NOT NULL, "VatRatePct" TEXT NOT NULL, "TaxCode" TEXT NOT NULL, "AgingDays" INTEGER NOT NULL, "CostSourceApp" TEXT NOT NULL, "UpdatedAt" TEXT NOT NULL, "IsActive" INTEGER NOT NULL);""",
                """CREATE TABLE IF NOT EXISTS "CustomerTiers" ("Id" INTEGER NOT NULL CONSTRAINT "PK_CustomerTiers" PRIMARY KEY AUTOINCREMENT, "OrgId" TEXT NOT NULL, "TierCode" TEXT NOT NULL, "TierName" TEXT NOT NULL, "TierGroup" TEXT NOT NULL, "DefaultDiscountPct" TEXT NOT NULL, "CreditTermDays" INTEGER NOT NULL, "MinQuarterlyQuotaVnd" TEXT NOT NULL, "FallbackTierCode" TEXT NULL, "AllowDealDeskOverride" INTEGER NOT NULL, "MaxOverridePct" TEXT NOT NULL, "Priority" INTEGER NOT NULL, "IsActive" INTEGER NOT NULL);""",
                """CREATE TABLE IF NOT EXISTS "VolumeBrackets" ("Id" INTEGER NOT NULL CONSTRAINT "PK_VolumeBrackets" PRIMARY KEY AUTOINCREMENT, "OrgId" TEXT NOT NULL, "BracketCode" TEXT NOT NULL, "BracketName" TEXT NOT NULL, "ChannelCode" TEXT NULL, "TierCode" TEXT NULL, "MinQty" INTEGER NOT NULL, "MaxQty" INTEGER NULL, "ExtraDiscountPct" TEXT NOT NULL, "Priority" INTEGER NOT NULL, "IsActive" INTEGER NOT NULL);""",
                """CREATE TABLE IF NOT EXISTS "SalesChannelFees" ("Id" INTEGER NOT NULL CONSTRAINT "PK_SalesChannelFees" PRIMARY KEY AUTOINCREMENT, "OrgId" TEXT NOT NULL, "ChannelCode" TEXT NOT NULL, "ChannelName" TEXT NOT NULL, "ChannelType" TEXT NOT NULL, "PlatformCommissionPct" TEXT NOT NULL, "PaymentFeePct" TEXT NOT NULL, "FreeshipXtraPct" TEXT NOT NULL, "VoucherXtraPct" TEXT NOT NULL, "PiShipFixedVnd" TEXT NOT NULL, "AffiliateDefaultPct" TEXT NOT NULL, "ExpectedReturnRtoPct" TEXT NOT NULL, "ReturnLogisticsCostVnd" TEXT NOT NULL, "PackagingCostVnd" TEXT NOT NULL, "PlatformTaxWithholdingPct" TEXT NOT NULL, "EffectiveFrom" TEXT NOT NULL, "EffectiveTo" TEXT NULL, "IsActive" INTEGER NOT NULL);""",
                """CREATE TABLE IF NOT EXISTS "MarginGuardrails" ("Id" INTEGER NOT NULL CONSTRAINT "PK_MarginGuardrails" PRIMARY KEY AUTOINCREMENT, "OrgId" TEXT NOT NULL, "RuleCode" TEXT NOT NULL, "ScopeType" TEXT NOT NULL, "ScopeValue" TEXT NOT NULL, "ChannelCode" TEXT NULL, "MinFloorMarginPct" TEXT NOT NULL, "WarningMarginPct" TEXT NOT NULL, "TargetMarginPct" TEXT NOT NULL, "MaxDiscountFromMsrpPct" TEXT NOT NULL, "HardBlockBelowFloor" INTEGER NOT NULL, "RequireL1BelowPct" TEXT NOT NULL, "RequireL2BelowPct" TEXT NOT NULL, "AutoFreezeOnBreach" INTEGER NOT NULL, "IsActive" INTEGER NOT NULL);""",
                """CREATE TABLE IF NOT EXISTS "TaxRules" ("Id" INTEGER NOT NULL CONSTRAINT "PK_TaxRules" PRIMARY KEY AUTOINCREMENT, "OrgId" TEXT NOT NULL, "TaxCode" TEXT NOT NULL, "TaxName" TEXT NOT NULL, "VatRatePct" TEXT NOT NULL, "IsVatReduction2026" INTEGER NOT NULL, "LegalReferenceNo" TEXT NOT NULL, "ApplicableSector" TEXT NOT NULL, "PriceDisplayMode" TEXT NOT NULL, "EffectiveFrom" TEXT NOT NULL, "EffectiveTo" TEXT NULL, "IsActive" INTEGER NOT NULL);""",
                """CREATE TABLE IF NOT EXISTS "PromotionCampaigns" ("Id" INTEGER NOT NULL CONSTRAINT "PK_PromotionCampaigns" PRIMARY KEY AUTOINCREMENT, "OrgId" TEXT NOT NULL, "PromoCode" TEXT NOT NULL, "PromoName" TEXT NOT NULL, "PromoType" TEXT NOT NULL, "ChannelCode" TEXT NOT NULL, "StackableGroup" TEXT NOT NULL, "IsStackable" INTEGER NOT NULL, "DiscountType" TEXT NOT NULL, "DiscountValue" TEXT NOT NULL, "MinOrderValueVnd" TEXT NOT NULL, "BudgetCapVnd" TEXT NOT NULL, "BurnedBudgetVnd" TEXT NOT NULL, "GovNotificationNo" TEXT NULL, "StartAt" TEXT NOT NULL, "EndAt" TEXT NOT NULL, "ApprovalStatus" TEXT NOT NULL, "IsActive" INTEGER NOT NULL);""",
                """CREATE TABLE IF NOT EXISTS "CompetitorPrices" ("Id" INTEGER NOT NULL CONSTRAINT "PK_CompetitorPrices" PRIMARY KEY AUTOINCREMENT, "OrgId" TEXT NOT NULL, "ItemCode" TEXT NOT NULL, "CompetitorName" TEXT NOT NULL, "CompetitorChannel" TEXT NOT NULL, "ObservedListPriceVnd" TEXT NOT NULL, "ShippingFeeVnd" TEXT NOT NULL, "ShopVoucherVnd" TEXT NOT NULL, "EffectiveCompetitorPriceVnd" TEXT NOT NULL, "OurActivePriceVnd" TEXT NOT NULL, "FloorPriceVnd" TEXT NOT NULL, "PriceGapPct" TEXT NOT NULL, "PpiIndex" TEXT NOT NULL, "AlertStatus" TEXT NOT NULL, "CircuitBreakerTriggered" INTEGER NOT NULL, "TrustScore" INTEGER NOT NULL, "SourceUrl" TEXT NULL, "CapturedAt" TEXT NOT NULL, "Notes" TEXT NULL, "IsOutlier" INTEGER NOT NULL);""",
                """CREATE TABLE IF NOT EXISTS "PriceOverrideRequests" ("Id" INTEGER NOT NULL CONSTRAINT "PK_PriceOverrideRequests" PRIMARY KEY AUTOINCREMENT, "OrgId" TEXT NOT NULL, "OverrideCode" TEXT NOT NULL, "QuoteRefNo" TEXT NOT NULL, "SourceApp" TEXT NOT NULL, "CustomerName" TEXT NOT NULL, "CustomerTierCode" TEXT NOT NULL, "ChannelCode" TEXT NOT NULL, "ItemCode" TEXT NOT NULL, "Qty" INTEGER NOT NULL, "StandardPriceVnd" TEXT NOT NULL, "RequestedPriceVnd" TEXT NOT NULL, "LandedCostSnapshotVnd" TEXT NOT NULL, "ProjectedNetMarginPct" TEXT NOT NULL, "BreachSeverity" TEXT NOT NULL, "ReasonCode" TEXT NOT NULL, "CompetitorQuoteNote" TEXT NULL, "Status" TEXT NOT NULL, "RequestedBy" TEXT NOT NULL, "ApproverId" TEXT NULL, "SlaDeadlineAt" TEXT NOT NULL, "OverrideToken" TEXT NULL, "TokenExpiresAt" TEXT NULL, "DecisionNote" TEXT NULL, "CreatedAt" TEXT NOT NULL, "DecidedAt" TEXT NULL);""",
                """CREATE TABLE IF NOT EXISTS "PriceAuditLogs" ("Id" INTEGER NOT NULL CONSTRAINT "PK_PriceAuditLogs" PRIMARY KEY AUTOINCREMENT, "OrgId" TEXT NOT NULL, "EntityName" TEXT NOT NULL, "EntityId" TEXT NOT NULL, "PriceListCode" TEXT NULL, "Action" TEXT NOT NULL, "ItemCode" TEXT NULL, "ChannelCode" TEXT NULL, "Tier" TEXT NULL, "OldPriceVnd" TEXT NULL, "NewPriceVnd" TEXT NULL, "DeltaPct" TEXT NULL, "OldValueJson" TEXT NULL, "NewValueJson" TEXT NULL, "ActorId" TEXT NOT NULL, "ActorRole" TEXT NOT NULL, "Reason" TEXT NOT NULL, "CorrelationId" TEXT NULL, "CreatedAt" TEXT NOT NULL);"""
            };
            foreach (var sql in sqliteTables)
            {
                await db.Database.ExecuteSqlRawAsync(sql);
            }
        }
    }

    private static async Task EnsureSqliteColumnAsync(AppDbContext db, string table, string col, string colDef)
    {
        var conn = db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = $"PRAGMA table_info({table});";
        var exists = false;
        await using (var reader = await cmd.ExecuteReaderAsync())
        {
            while (await reader.ReadAsync())
            {
                if (string.Equals(reader.GetString(1), col, StringComparison.OrdinalIgnoreCase))
                {
                    exists = true;
                    break;
                }
            }
        }
        if (!exists)
        {
            await using var alter = conn.CreateCommand();
            alter.CommandText = $"ALTER TABLE \"{table}\" ADD COLUMN \"{col}\" {colDef};";
            await alter.ExecuteNonQueryAsync();
        }
    }

    public static async Task SeedAsync(AppDbContext db)
    {
        await EnsureSchemaAsync(db);

        var org = TenantContext.DefaultOrgId;
        if (!await db.Orgs.AnyAsync(o => o.Id == org))
        {
            db.Orgs.Add(new Org
            {
                Id = org,
                Name = "Doanh nghiệp Chuẩn — Quản trị Giá",
                ApiKey = "demo-pricing",
                PlanTier = "Enterprise",
                IsActive = true
            });
            await db.SaveChangesAsync();
        }

        await SeedMasterTablesAsync(db, org);
        await SeedPriceListsAndItemsAsync(db, org);
        await SeedCompetitorsOverridesAndAuditAsync(db, org);
    }

    private static async Task SeedMasterTablesAsync(AppDbContext db, Guid org)
    {
        var today = DateTime.Today;

        if (!await db.TaxRules.AnyAsync(x => x.OrgId == org))
        {
            db.TaxRules.AddRange(
                new TaxRule { OrgId = org, TaxCode = "VAT10", TaxName = "Thuế GTGT chuẩn 10% (Ô tô, Xe máy, Phụ kiện công nghệ)", VatRatePct = 10m, IsVatReduction2026 = false, LegalReferenceNo = "Luật Thuế GTGT 2024", ApplicableSector = "Ô tô, Xe máy, Điện tử", PriceDisplayMode = "TaxInclusive", EffectiveFrom = today.AddYears(-1), IsActive = true },
                new TaxRule { OrgId = org, TaxCode = "VAT08", TaxName = "Thuế GTGT ưu đãi 8% (Chính sách kích cầu 2026)", VatRatePct = 8m, IsVatReduction2026 = true, LegalReferenceNo = "Nghị định giảm VAT 2026", ApplicableSector = "Phụ tùng, Dịch vụ bảo dưỡng, Quà tặng", PriceDisplayMode = "TaxInclusive", EffectiveFrom = today.AddMonths(-6), EffectiveTo = today.AddMonths(12), IsActive = true },
                new TaxRule { OrgId = org, TaxCode = "VAT05", TaxName = "Thuế GTGT 5% (Nhóm thiết bị chuyên dụng)", VatRatePct = 5m, IsVatReduction2026 = false, LegalReferenceNo = "Thông tư 78/2021/TT-BTC", ApplicableSector = "Thiết bị y tế / giáo dục", PriceDisplayMode = "TaxExclusive", EffectiveFrom = today.AddYears(-1), IsActive = true },
                new TaxRule { OrgId = org, TaxCode = "VAT00", TaxName = "Thuế suất 0% (Xuất khẩu / Khu chế xuất)", VatRatePct = 0m, IsVatReduction2026 = false, LegalReferenceNo = "TT78 2.1.0", ApplicableSector = "Xuất khẩu B2B", PriceDisplayMode = "TaxExclusive", EffectiveFrom = today.AddYears(-1), IsActive = true }
            );
            await db.SaveChangesAsync();
        }

        if (!await db.SalesChannelFees.AnyAsync(x => x.OrgId == org))
        {
            db.SalesChannelFees.AddRange(
                new SalesChannelFee { OrgId = org, ChannelCode = "SHOWROOM", ChannelName = "Showroom & Bán lẻ Trực tiếp", ChannelType = "Showroom", PlatformCommissionPct = 0m, PaymentFeePct = 0.8m, FreeshipXtraPct = 0m, VoucherXtraPct = 0m, PiShipFixedVnd = 0m, AffiliateDefaultPct = 0.5m, ExpectedReturnRtoPct = 0.5m, ReturnLogisticsCostVnd = 0m, PackagingCostVnd = 15_000m, PlatformTaxWithholdingPct = 0m, EffectiveFrom = today.AddMonths(-6), IsActive = true },
                new SalesChannelFee { OrgId = org, ChannelCode = "B2B", ChannelName = "Kênh Bán sỉ Doanh nghiệp (B2B / MOQ)", ChannelType = "B2B", PlatformCommissionPct = 0m, PaymentFeePct = 0.2m, FreeshipXtraPct = 0m, VoucherXtraPct = 0m, PiShipFixedVnd = 0m, AffiliateDefaultPct = 1.0m, ExpectedReturnRtoPct = 0.3m, ReturnLogisticsCostVnd = 25_000m, PackagingCostVnd = 10_000m, PlatformTaxWithholdingPct = 0m, EffectiveFrom = today.AddMonths(-6), IsActive = true },
                new SalesChannelFee { OrgId = org, ChannelCode = "DEALER", ChannelName = "Hệ thống Đại lý Ủy quyền", ChannelType = "Dealer", PlatformCommissionPct = 0m, PaymentFeePct = 0.1m, FreeshipXtraPct = 0m, VoucherXtraPct = 0m, PiShipFixedVnd = 0m, AffiliateDefaultPct = 0m, ExpectedReturnRtoPct = 0.2m, ReturnLogisticsCostVnd = 0m, PackagingCostVnd = 8_000m, PlatformTaxWithholdingPct = 0m, EffectiveFrom = today.AddMonths(-6), IsActive = true },
                new SalesChannelFee { OrgId = org, ChannelCode = "TIKTOK", ChannelName = "TikTok Shop Mall VN (2026)", ChannelType = "Marketplace", PlatformCommissionPct = 4.5m, PaymentFeePct = 3.0m, FreeshipXtraPct = 4.0m, VoucherXtraPct = 2.0m, PiShipFixedVnd = 1_620m, AffiliateDefaultPct = 6.0m, ExpectedReturnRtoPct = 5.5m, ReturnLogisticsCostVnd = 28_000m, PackagingCostVnd = 8_500m, PlatformTaxWithholdingPct = 1.5m, EffectiveFrom = today.AddMonths(-3), IsActive = true },
                new SalesChannelFee { OrgId = org, ChannelCode = "SHOPEE", ChannelName = "Shopee Mall VN (2026)", ChannelType = "Marketplace", PlatformCommissionPct = 5.0m, PaymentFeePct = 4.0m, FreeshipXtraPct = 4.5m, VoucherXtraPct = 2.0m, PiShipFixedVnd = 1_620m, AffiliateDefaultPct = 2.5m, ExpectedReturnRtoPct = 4.0m, ReturnLogisticsCostVnd = 26_000m, PackagingCostVnd = 8_500m, PlatformTaxWithholdingPct = 1.5m, EffectiveFrom = today.AddMonths(-3), IsActive = true },
                new SalesChannelFee { OrgId = org, ChannelCode = "LAZADA", ChannelName = "Lazada LazMall VN (2026)", ChannelType = "Marketplace", PlatformCommissionPct = 4.8m, PaymentFeePct = 3.2m, FreeshipXtraPct = 4.0m, VoucherXtraPct = 1.5m, PiShipFixedVnd = 1_500m, AffiliateDefaultPct = 2.0m, ExpectedReturnRtoPct = 4.2m, ReturnLogisticsCostVnd = 27_000m, PackagingCostVnd = 8_000m, PlatformTaxWithholdingPct = 1.5m, EffectiveFrom = today.AddMonths(-3), IsActive = true }
            );
            await db.SaveChangesAsync();
        }

        if (!await db.CustomerTiers.AnyAsync(x => x.OrgId == org))
        {
            db.CustomerTiers.AddRange(
                new CustomerTier { OrgId = org, TierCode = "Default", TierName = "Khách lẻ Niêm yết", TierGroup = "Retail", DefaultDiscountPct = 0m, CreditTermDays = 0, MinQuarterlyQuotaVnd = 0m, FallbackTierCode = null, AllowDealDeskOverride = true, MaxOverridePct = 5m, Priority = 10, IsActive = true },
                new CustomerTier { OrgId = org, TierCode = "Dealer", TierName = "Đại lý Ủy quyền Cấp 1", TierGroup = "Dealer", DefaultDiscountPct = 6m, CreditTermDays = 30, MinQuarterlyQuotaVnd = 1_500_000_000m, FallbackTierCode = "Default", AllowDealDeskOverride = true, MaxOverridePct = 8m, Priority = 50, IsActive = true },
                new CustomerTier { OrgId = org, TierCode = "VIP", TierName = "Đối tác Chiến lược VIP", TierGroup = "VIP", DefaultDiscountPct = 8m, CreditTermDays = 45, MinQuarterlyQuotaVnd = 3_000_000_000m, FallbackTierCode = "Dealer", AllowDealDeskOverride = true, MaxOverridePct = 12m, Priority = 80, IsActive = true },
                new CustomerTier { OrgId = org, TierCode = "Showroom-VIP", TierName = "Showroom Đối tác VIP", TierGroup = "Showroom", DefaultDiscountPct = 10m, CreditTermDays = 30, MinQuarterlyQuotaVnd = 800_000_000m, FallbackTierCode = "Dealer", AllowDealDeskOverride = true, MaxOverridePct = 10m, Priority = 75, IsActive = true },
                new CustomerTier { OrgId = org, TierCode = "B2B-MOQ20", TierName = "B2B Doanh nghiệp (SL >= 20)", TierGroup = "B2B", DefaultDiscountPct = 15m, CreditTermDays = 15, MinQuarterlyQuotaVnd = 100_000_000m, FallbackTierCode = "Default", AllowDealDeskOverride = true, MaxOverridePct = 6m, Priority = 60, IsActive = true },
                new CustomerTier { OrgId = org, TierCode = "B2B-MOQ50", TierName = "B2B Doanh nghiệp (SL >= 50)", TierGroup = "B2B", DefaultDiscountPct = 22m, CreditTermDays = 30, MinQuarterlyQuotaVnd = 250_000_000m, FallbackTierCode = "B2B-MOQ20", AllowDealDeskOverride = true, MaxOverridePct = 8m, Priority = 65, IsActive = true },
                new CustomerTier { OrgId = org, TierCode = "B2B-MOQ200", TierName = "B2B Sỉ Lớn (SL >= 200)", TierGroup = "B2B", DefaultDiscountPct = 28m, CreditTermDays = 45, MinQuarterlyQuotaVnd = 800_000_000m, FallbackTierCode = "B2B-MOQ50", AllowDealDeskOverride = true, MaxOverridePct = 10m, Priority = 70, IsActive = true },
                new CustomerTier { OrgId = org, TierCode = "Retail-TikTok", TierName = "Gian hàng TikTok Shop", TierGroup = "Marketplace", DefaultDiscountPct = 2m, CreditTermDays = 7, MinQuarterlyQuotaVnd = 0m, FallbackTierCode = "Default", AllowDealDeskOverride = false, MaxOverridePct = 3m, Priority = 40, IsActive = true },
                new CustomerTier { OrgId = org, TierCode = "Retail-Shopee", TierName = "Gian hàng Shopee Mall", TierGroup = "Marketplace", DefaultDiscountPct = 0m, CreditTermDays = 7, MinQuarterlyQuotaVnd = 0m, FallbackTierCode = "Default", AllowDealDeskOverride = false, MaxOverridePct = 3m, Priority = 40, IsActive = true }
            );
            await db.SaveChangesAsync();
        }

        if (!await db.VolumeBrackets.AnyAsync(x => x.OrgId == org))
        {
            db.VolumeBrackets.AddRange(
                new VolumeBracket { OrgId = org, BracketCode = "MOQ-1", BracketName = "Đơn lẻ tiêu chuẩn (1 - 19 sp)", ChannelCode = null, TierCode = "Default", MinQty = 1, MaxQty = 19, ExtraDiscountPct = 0m, Priority = 10, IsActive = true },
                new VolumeBracket { OrgId = org, BracketCode = "MOQ-20", BracketName = "B2B Bậc 1 (20 - 49 sp)", ChannelCode = "B2B", TierCode = "B2B-MOQ20", MinQty = 20, MaxQty = 49, ExtraDiscountPct = 15m, Priority = 20, IsActive = true },
                new VolumeBracket { OrgId = org, BracketCode = "MOQ-50", BracketName = "B2B Bậc 2 (50 - 199 sp)", ChannelCode = "B2B", TierCode = "B2B-MOQ50", MinQty = 50, MaxQty = 199, ExtraDiscountPct = 22m, Priority = 30, IsActive = true },
                new VolumeBracket { OrgId = org, BracketCode = "MOQ-200", BracketName = "B2B Đại dự án (200+ sp)", ChannelCode = "B2B", TierCode = "B2B-MOQ200", MinQty = 200, MaxQty = null, ExtraDiscountPct = 28m, Priority = 40, IsActive = true }
            );
            await db.SaveChangesAsync();
        }

        if (!await db.ProductCosts.AnyAsync(x => x.OrgId == org))
        {
            db.ProductCosts.AddRange(
                new ProductCost { OrgId = org, ItemCode = "XM-ALPHA-150", SkuName = "Xe máy Alpha 150cc ABS", CategoryCode = "MOTO", Brand = "AlphaMoto", BaseUom = "CHIEC", CostingMethod = "WeightedAvg", BaseCostVnd = 33_500_000m, InboundFreightVnd = 650_000m, ImportDutyPct = 0m, LandedCostVnd = 34_150_000m, VatRatePct = 10m, TaxCode = "VAT10", AgingDays = 18, CostSourceApp = "MiniWMS", IsActive = true },
                new ProductCost { OrgId = org, ItemCode = "XM-BETA-125", SkuName = "Xe tay ga Beta 125cc SmartKey", CategoryCode = "MOTO", Brand = "BetaMoto", BaseUom = "CHIEC", CostingMethod = "WeightedAvg", BaseCostVnd = 23_800_000m, InboundFreightVnd = 520_000m, ImportDutyPct = 0m, LandedCostVnd = 24_320_000m, VatRatePct = 10m, TaxCode = "VAT10", AgingDays = 24, CostSourceApp = "MiniWMS", IsActive = true },
                new ProductCost { OrgId = org, ItemCode = "XM-PRO-300", SkuName = "Xe mô tô Pro 300 Touring", CategoryCode = "MOTO", Brand = "AlphaMoto", BaseUom = "CHIEC", CostingMethod = "FIFO", BaseCostVnd = 67_000_000m, InboundFreightVnd = 1_200_000m, ImportDutyPct = 0m, LandedCostVnd = 68_200_000m, VatRatePct = 10m, TaxCode = "VAT10", AgingDays = 42, CostSourceApp = "MiniWMS", IsActive = true },
                new ProductCost { OrgId = org, ItemCode = "HY-ACC-SPE", SkuName = "Sedan Accent 1.5 AT Đặc Biệt", CategoryCode = "AUTO", Brand = "Hyundai", BaseUom = "XE", CostingMethod = "FIFO", BaseCostVnd = 452_000_000m, InboundFreightVnd = 4_500_000m, ImportDutyPct = 0m, LandedCostVnd = 456_500_000m, VatRatePct = 10m, TaxCode = "VAT10", AgingDays = 15, CostSourceApp = "MiniShowroom", IsActive = true },
                new ProductCost { OrgId = org, ItemCode = "HY-CRE-PRE", SkuName = "SUV Creta 1.5 Cao Cấp", CategoryCode = "AUTO", Brand = "Hyundai", BaseUom = "XE", CostingMethod = "FIFO", BaseCostVnd = 520_000_000m, InboundFreightVnd = 5_000_000m, ImportDutyPct = 0m, LandedCostVnd = 525_000_000m, VatRatePct = 10m, TaxCode = "VAT10", AgingDays = 22, CostSourceApp = "MiniShowroom", IsActive = true },
                new ProductCost { OrgId = org, ItemCode = "HY-TUC-SPE", SkuName = "SUV Tucson 2.0 Đặc Biệt", CategoryCode = "AUTO", Brand = "Hyundai", BaseUom = "XE", CostingMethod = "FIFO", BaseCostVnd = 688_000_000m, InboundFreightVnd = 6_000_000m, ImportDutyPct = 0m, LandedCostVnd = 694_000_000m, VatRatePct = 10m, TaxCode = "VAT10", AgingDays = 19, CostSourceApp = "MiniShowroom", IsActive = true },
                new ProductCost { OrgId = org, ItemCode = "HY-SF25-CAL", SkuName = "Santa Fe 2025 Calligraphy 2.5T", CategoryCode = "AUTO", Brand = "Hyundai", BaseUom = "XE", CostingMethod = "FIFO", BaseCostVnd = 1_085_000_000m, InboundFreightVnd = 8_000_000m, ImportDutyPct = 0m, LandedCostVnd = 1_093_000_000m, VatRatePct = 10m, TaxCode = "VAT10", AgingDays = 11, CostSourceApp = "MiniShowroom", IsActive = true },
                new ProductCost { OrgId = org, ItemCode = "HY-PAL-EXC", SkuName = "Palisade Exclusive 7 chỗ", CategoryCode = "AUTO", Brand = "Hyundai", BaseUom = "XE", CostingMethod = "FIFO", BaseCostVnd = 1_195_000_000m, InboundFreightVnd = 9_000_000m, ImportDutyPct = 0m, LandedCostVnd = 1_204_000_000m, VatRatePct = 10m, TaxCode = "VAT10", AgingDays = 35, CostSourceApp = "MiniShowroom", IsActive = true },
                new ProductCost { OrgId = org, ItemCode = "HY-CUS-SPE", SkuName = "Custin MPV 2.0T Đặc Biệt", CategoryCode = "AUTO", Brand = "Hyundai", BaseUom = "XE", CostingMethod = "FIFO", BaseCostVnd = 762_000_000m, InboundFreightVnd = 6_000_000m, ImportDutyPct = 0m, LandedCostVnd = 768_000_000m, VatRatePct = 10m, TaxCode = "VAT10", AgingDays = 14, CostSourceApp = "MiniShowroom", IsActive = true },
                new ProductCost { OrgId = org, ItemCode = "PT-LOC-01", SkuName = "Lọc nhớt động cơ chính hãng", CategoryCode = "PARTS", Brand = "Mobis", BaseUom = "CAI", CostingMethod = "WeightedAvg", BaseCostVnd = 158_000m, InboundFreightVnd = 12_000m, ImportDutyPct = 5m, LandedCostVnd = 177_900m, VatRatePct = 8m, TaxCode = "VAT08", AgingDays = 28, CostSourceApp = "MiniParts", IsActive = true },
                new ProductCost { OrgId = org, ItemCode = "PT-DAU-02", SkuName = "Dầu động cơ tổng hợp 5W-30 (4L)", CategoryCode = "PARTS", Brand = "ShellHelix", BaseUom = "CAN", CostingMethod = "WeightedAvg", BaseCostVnd = 255_000m, InboundFreightVnd = 15_000m, ImportDutyPct = 0m, LandedCostVnd = 270_000m, VatRatePct = 8m, TaxCode = "VAT08", AgingDays = 19, CostSourceApp = "MiniParts", IsActive = true },
                new ProductCost { OrgId = org, ItemCode = "PT-ACQUY-60AH", SkuName = "Ắc quy khô AGM 12V 60Ah", CategoryCode = "PARTS", Brand = "Varta", BaseUom = "BINH", CostingMethod = "WeightedAvg", BaseCostVnd = 2_380_000m, InboundFreightVnd = 65_000m, ImportDutyPct = 5m, LandedCostVnd = 2_564_000m, VatRatePct = 8m, TaxCode = "VAT08", AgingDays = 33, CostSourceApp = "MiniParts", IsActive = true },
                new ProductCost { OrgId = org, ItemCode = "PT-MAPHANH-GOM", SkuName = "Bộ má phanh gốm Ceramic trước", CategoryCode = "PARTS", Brand = "Brembo", BaseUom = "BO", CostingMethod = "WeightedAvg", BaseCostVnd = 1_360_000m, InboundFreightVnd = 45_000m, ImportDutyPct = 5m, LandedCostVnd = 1_473_000m, VatRatePct = 8m, TaxCode = "VAT08", AgingDays = 47, CostSourceApp = "MiniParts", IsActive = true },
                new ProductCost { OrgId = org, ItemCode = "PT-LOC-GIO-SF", SkuName = "Lọc gió động cơ Santa Fe", CategoryCode = "PARTS", Brand = "Mobis", BaseUom = "CAI", CostingMethod = "WeightedAvg", BaseCostVnd = 355_000m, InboundFreightVnd = 18_000m, ImportDutyPct = 5m, LandedCostVnd = 390_750m, VatRatePct = 8m, TaxCode = "VAT08", AgingDays = 21, CostSourceApp = "MiniParts", IsActive = true },
                new ProductCost { OrgId = org, ItemCode = "DV-BD-10K", SkuName = "Gói bảo dưỡng định kỳ 10.000 km", CategoryCode = "SERVICE", Brand = "ServicePro", BaseUom = "GOI", CostingMethod = "Standard", BaseCostVnd = 720_000m, InboundFreightVnd = 0m, ImportDutyPct = 0m, LandedCostVnd = 720_000m, VatRatePct = 8m, TaxCode = "VAT08", AgingDays = 0, CostSourceApp = "MiniService", IsActive = true },
                new ProductCost { OrgId = org, ItemCode = "DV-BD-40K", SkuName = "Gói đại bảo dưỡng cấp lớn 40.000 km", CategoryCode = "SERVICE", Brand = "ServicePro", BaseUom = "GOI", CostingMethod = "Standard", BaseCostVnd = 2_650_000m, InboundFreightVnd = 0m, ImportDutyPct = 0m, LandedCostVnd = 2_650_000m, VatRatePct = 8m, TaxCode = "VAT08", AgingDays = 0, CostSourceApp = "MiniService", IsActive = true },
                new ProductCost { OrgId = org, ItemCode = "BH-VATCHAT-1Y", SkuName = "Bảo hiểm Vật chất xe 1 năm (1.5%)", CategoryCode = "INSURANCE", Brand = "MiniInsurance", BaseUom = "HD", CostingMethod = "Standard", BaseCostVnd = 11_200_000m, InboundFreightVnd = 0m, ImportDutyPct = 0m, LandedCostVnd = 11_200_000m, VatRatePct = 10m, TaxCode = "VAT10", AgingDays = 0, CostSourceApp = "MiniInsurance", IsActive = true },
                new ProductCost { OrgId = org, ItemCode = "DEN-MAN-HINH-PRO", SkuName = "Đèn LED treo màn hình Pro chống chói", CategoryCode = "ECOM", Brand = "Baseus", BaseUom = "CAI", CostingMethod = "WeightedAvg", BaseCostVnd = 345_000m, InboundFreightVnd = 22_000m, ImportDutyPct = 5m, LandedCostVnd = 384_250m, VatRatePct = 10m, TaxCode = "VAT10", AgingDays = 16, CostSourceApp = "DropshipOpsVN", IsActive = true },
                new ProductCost { OrgId = org, ItemCode = "HUB-USBC-8IN1", SkuName = "Hub chuyển đổi USB-C 8-in-1 100W PD", CategoryCode = "ECOM", Brand = "Ugreen", BaseUom = "CAI", CostingMethod = "WeightedAvg", BaseCostVnd = 228_000m, InboundFreightVnd = 16_000m, ImportDutyPct = 5m, LandedCostVnd = 255_400m, VatRatePct = 10m, TaxCode = "VAT10", AgingDays = 25, CostSourceApp = "DropshipOpsVN", IsActive = true },
                new ProductCost { OrgId = org, ItemCode = "GIA-DO-DUAL-ARM", SkuName = "Giá đỡ màn hình kép khí nén Dual Arm", CategoryCode = "ECOM", Brand = "HumanMotion", BaseUom = "BO", CostingMethod = "WeightedAvg", BaseCostVnd = 540_000m, InboundFreightVnd = 48_000m, ImportDutyPct = 5m, LandedCostVnd = 615_000m, VatRatePct = 10m, TaxCode = "VAT10", AgingDays = 38, CostSourceApp = "DropshipOpsVN", IsActive = true },
                new ProductCost { OrgId = org, ItemCode = "BINH-GIU-NHIET-500", SkuName = "Bình giữ nhiệt Inox 316 cao cấp 500ml", CategoryCode = "ECOM", Brand = "LocknLock", BaseUom = "CAI", CostingMethod = "WeightedAvg", BaseCostVnd = 92_000m, InboundFreightVnd = 9_000m, ImportDutyPct = 5m, LandedCostVnd = 105_600m, VatRatePct = 8m, TaxCode = "VAT08", AgingDays = 96, CostSourceApp = "MiniWMS", IsActive = true },
                new ProductCost { OrgId = org, ItemCode = "QUA-TANG-B2B-SET", SkuName = "Bộ quà tặng Doanh nghiệp (Bình + Sổ + Bút)", CategoryCode = "B2B_GIFT", Brand = "CorpGift", BaseUom = "SET", CostingMethod = "Standard", BaseCostVnd = 235_000m, InboundFreightVnd = 15_000m, ImportDutyPct = 0m, LandedCostVnd = 250_000m, VatRatePct = 8m, TaxCode = "VAT08", AgingDays = 12, CostSourceApp = "MiniWMS", IsActive = true }
            );
            await db.SaveChangesAsync();
        }

        if (!await db.MarginGuardrails.AnyAsync(x => x.OrgId == org))
        {
            db.MarginGuardrails.AddRange(
                new MarginGuardrail { OrgId = org, RuleCode = "GR-GLOBAL", ScopeType = "Global", ScopeValue = "*", ChannelCode = null, MinFloorMarginPct = 6.0m, WarningMarginPct = 12.0m, TargetMarginPct = 18.0m, MaxDiscountFromMsrpPct = 35.0m, HardBlockBelowFloor = true, RequireL1BelowPct = 12.0m, RequireL2BelowPct = 6.0m, AutoFreezeOnBreach = false, IsActive = true },
                new MarginGuardrail { OrgId = org, RuleCode = "GR-AUTO", ScopeType = "Category", ScopeValue = "AUTO", ChannelCode = null, MinFloorMarginPct = 4.0m, WarningMarginPct = 8.0m, TargetMarginPct = 12.0m, MaxDiscountFromMsrpPct = 15.0m, HardBlockBelowFloor = true, RequireL1BelowPct = 8.0m, RequireL2BelowPct = 4.0m, AutoFreezeOnBreach = true, IsActive = true },
                new MarginGuardrail { OrgId = org, RuleCode = "GR-ECOM-TIKTOK", ScopeType = "Channel", ScopeValue = "TIKTOK", ChannelCode = "TIKTOK", MinFloorMarginPct = 8.0m, WarningMarginPct = 14.0m, TargetMarginPct = 22.0m, MaxDiscountFromMsrpPct = 30.0m, HardBlockBelowFloor = true, RequireL1BelowPct = 14.0m, RequireL2BelowPct = 8.0m, AutoFreezeOnBreach = true, IsActive = true },
                new MarginGuardrail { OrgId = org, RuleCode = "GR-ECOM-SHOPEE", ScopeType = "Channel", ScopeValue = "SHOPEE", ChannelCode = "SHOPEE", MinFloorMarginPct = 8.0m, WarningMarginPct = 14.0m, TargetMarginPct = 22.0m, MaxDiscountFromMsrpPct = 30.0m, HardBlockBelowFloor = true, RequireL1BelowPct = 14.0m, RequireL2BelowPct = 8.0m, AutoFreezeOnBreach = true, IsActive = true },
                new MarginGuardrail { OrgId = org, RuleCode = "GR-B2B-GIFT", ScopeType = "Category", ScopeValue = "B2B_GIFT", ChannelCode = "B2B", MinFloorMarginPct = 10.0m, WarningMarginPct = 16.0m, TargetMarginPct = 25.0m, MaxDiscountFromMsrpPct = 35.0m, HardBlockBelowFloor = true, RequireL1BelowPct = 16.0m, RequireL2BelowPct = 10.0m, AutoFreezeOnBreach = false, IsActive = true }
            );
            await db.SaveChangesAsync();
        }

        if (!await db.PromotionCampaigns.AnyAsync(x => x.OrgId == org))
        {
            db.PromotionCampaigns.AddRange(
                new PromotionCampaign { OrgId = org, PromoCode = "PROMO-TIKTOK-MEGA5", PromoName = "TikTok Shop Mega Sale 5% Giỏ hàng", PromoType = "FlashSale", ChannelCode = "TIKTOK", StackableGroup = "MEGA", IsStackable = false, DiscountType = "Pct", DiscountValue = 5m, MinOrderValueVnd = 500_000m, BudgetCapVnd = 120_000_000m, BurnedBudgetVnd = 48_500_000m, GovNotificationNo = null, StartAt = today.AddDays(-10), EndAt = today.AddDays(20), ApprovalStatus = "Approved", IsActive = true },
                new PromotionCampaign { OrgId = org, PromoCode = "PROMO-SHOPEE-VOUCHER30", PromoName = "Shopee Mall Voucher 30K Đơn từ 500K", PromoType = "Voucher", ChannelCode = "SHOPEE", StackableGroup = "VOUCHER", IsStackable = true, DiscountType = "FixedVnd", DiscountValue = 30_000m, MinOrderValueVnd = 500_000m, BudgetCapVnd = 80_000_000m, BurnedBudgetVnd = 31_200_000m, GovNotificationNo = null, StartAt = today.AddDays(-15), EndAt = today.AddDays(45), ApprovalStatus = "Approved", IsActive = true },
                new PromotionCampaign { OrgId = org, PromoCode = "REBATE-DEALER-Q2", PromoName = "Rebate Cuối Quý 2 Đại lý đạt 100% KPI", PromoType = "TieredRebate", ChannelCode = "DEALER", StackableGroup = "REBATE", IsStackable = true, DiscountType = "Pct", DiscountValue = 2.5m, MinOrderValueVnd = 500_000_000m, BudgetCapVnd = 450_000_000m, BurnedBudgetVnd = 185_000_000m, GovNotificationNo = null, StartAt = today.AddDays(-30), EndAt = today.AddDays(60), ApprovalStatus = "Approved", IsActive = true },
                new PromotionCampaign { OrgId = org, PromoCode = "CLEARANCE-AGING90", PromoName = "Xả kho Tồn > 90 ngày (Mùa Hè 2026)", PromoType = "BundleCombo", ChannelCode = "ALL", StackableGroup = "CLEARANCE", IsStackable = false, DiscountType = "Pct", DiscountValue = 15m, MinOrderValueVnd = 200_000m, BudgetCapVnd = 60_000_000m, BurnedBudgetVnd = 52_000_000m, GovNotificationNo = "SCT-HN-2026/0892", StartAt = today.AddDays(-5), EndAt = today.AddDays(25), ApprovalStatus = "Approved", IsActive = true }
            );
            await db.SaveChangesAsync();
        }
    }

    private static async Task SeedPriceListsAndItemsAsync(AppDbContext db, Guid org)
    {
        var t = DateTime.Today;
        var seedLists = new List<PriceList>
        {
            new() { OrgId = org, Code = "PL-2026-Q1", Name = "Bảng giá Niêm yết Quý 1/2026", ListType = "Base", ChannelCode = null, RegionCode = "VN-ALL", Priority = 100, EffectiveFrom = t.AddDays(-120), EffectiveTo = t.AddDays(-31), Status = "Expired", CreatedBy = "pricing.lead@minipricing.vn", ApprovedBy = "cfo@minipricing.vn", ApprovedAt = t.AddDays(-122) },
            new() { OrgId = org, Code = "PL-2026-Q2", Name = "Bảng giá Niêm yết & Đa kênh Q2/2026", ListType = "Base", ChannelCode = null, RegionCode = "VN-ALL", Priority = 100, EffectiveFrom = t.AddDays(-30), EffectiveTo = t.AddDays(60), Status = "Active", CreatedBy = "pricing.lead@minipricing.vn", ApprovedBy = "cfo@minipricing.vn", ApprovedAt = t.AddDays(-31) },
            new() { OrgId = org, Code = "PL-2026-Q3", Name = "Bảng giá Dự kiến Quý 3/2026", ListType = "Base", ChannelCode = null, RegionCode = "VN-ALL", Priority = 100, EffectiveFrom = t.AddDays(61), EffectiveTo = t.AddDays(150), Status = "Draft", CreatedBy = "analyst@minipricing.vn", Notes = "Cập nhật giá vốn phụ tùng & tối ưu biên sàn TikTok Q3" },
            new() { OrgId = org, Code = "PL-2026-Q4", Name = "Bảng giá Chiến dịch Cuối năm Q4/2026", ListType = "Base", ChannelCode = null, RegionCode = "VN-ALL", Priority = 100, EffectiveFrom = t.AddDays(151), EffectiveTo = t.AddDays(240), Status = "Scheduled", CreatedBy = "pricing.lead@minipricing.vn", ApprovedBy = "cfo@minipricing.vn", ApprovedAt = t.AddDays(-2) }
        };

        var existingLists = (await db.PriceLists.Where(p => p.OrgId == org).ToListAsync())
            .GroupBy(p => p.Code, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);

        var listsChanged = false;
        foreach (var sl in seedLists)
        {
            if (!existingLists.ContainsKey(sl.Code))
            {
                db.PriceLists.Add(sl);
                existingLists[sl.Code] = sl;
                listsChanged = true;
            }
        }
        if (listsChanged) await db.SaveChangesAsync();

        var listByCode = (await db.PriceLists.Where(p => p.OrgId == org).ToListAsync())
            .GroupBy(p => p.Code, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);

        var costs = (await db.ProductCosts.Where(c => c.OrgId == org).ToListAsync())
            .ToDictionary(c => c.ItemCode, StringComparer.OrdinalIgnoreCase);

        var rawItems = new (string ListCode, string ItemCode, string Tier, decimal Price, int MinQty, int? MaxQty)[]
        {
            // Q1 Expired
            ("PL-2026-Q1", "XM-ALPHA-150", "Default", 42_500_000m, 1, null),
            ("PL-2026-Q1", "XM-ALPHA-150", "Dealer", 39_800_000m, 1, null),
            ("PL-2026-Q1", "HY-ACC-SPE", "Default", 529_000_000m, 1, null),
            ("PL-2026-Q1", "HY-ACC-SPE", "Dealer", 502_000_000m, 1, null),

            // Q2 Active
            ("PL-2026-Q2", "XM-ALPHA-150", "Default", 44_900_000m, 1, null),
            ("PL-2026-Q2", "XM-ALPHA-150", "Dealer", 41_500_000m, 1, null),
            ("PL-2026-Q2", "XM-ALPHA-150", "VIP", 40_200_000m, 1, null),
            ("PL-2026-Q2", "XM-BETA-125", "Default", 31_200_000m, 1, null),
            ("PL-2026-Q2", "XM-BETA-125", "Dealer", 28_900_000m, 1, null),
            ("PL-2026-Q2", "XM-PRO-300", "Default", 89_000_000m, 1, null),
            ("PL-2026-Q2", "XM-PRO-300", "VIP", 82_500_000m, 1, null),
            ("PL-2026-Q2", "HY-ACC-SPE", "Default", 569_000_000m, 1, null),
            ("PL-2026-Q2", "HY-ACC-SPE", "Dealer", 538_000_000m, 1, null),
            ("PL-2026-Q2", "HY-ACC-SPE", "VIP", 525_000_000m, 1, null),
            ("PL-2026-Q2", "HY-CRE-PRE", "Default", 650_000_000m, 1, null),
            ("PL-2026-Q2", "HY-CRE-PRE", "Dealer", 618_000_000m, 1, null),
            ("PL-2026-Q2", "HY-TUC-SPE", "Default", 859_000_000m, 1, null),
            ("PL-2026-Q2", "HY-TUC-SPE", "Dealer", 816_000_000m, 1, null),
            ("PL-2026-Q2", "HY-SF25-CAL", "Default", 1_365_000_000m, 1, null),
            ("PL-2026-Q2", "HY-SF25-CAL", "VIP", 1_280_000_000m, 1, null),
            ("PL-2026-Q2", "PT-LOC-01", "Default", 285_000m, 1, null),
            ("PL-2026-Q2", "PT-DAU-02", "Default", 420_000m, 1, null),
            ("PL-2026-Q2", "PT-ACQUY-60AH", "Default", 3_850_000m, 1, null),
            ("PL-2026-Q2", "PT-ACQUY-60AH", "Dealer", 3_350_000m, 1, null),
            ("PL-2026-Q2", "DV-BD-10K", "Default", 1_280_000m, 1, null),
            ("PL-2026-Q2", "DV-BD-40K", "Default", 4_850_000m, 1, null),
            ("PL-2026-Q2", "DV-BD-40K", "VIP", 4_120_000m, 1, null),

            // Retail TikTok / Shopee (Q2 Active)
            ("PL-2026-Q2", "DEN-MAN-HINH-PRO", "Default", 849_000m, 1, null),
            ("PL-2026-Q2", "DEN-MAN-HINH-PRO", "Retail-TikTok", 790_000m, 1, null),
            ("PL-2026-Q2", "DEN-MAN-HINH-PRO", "Retail-Shopee", 815_000m, 1, null),
            ("PL-2026-Q2", "HUB-USBC-8IN1", "Default", 599_000m, 1, null),
            ("PL-2026-Q2", "HUB-USBC-8IN1", "Retail-TikTok", 549_000m, 1, null),
            ("PL-2026-Q2", "HUB-USBC-8IN1", "Retail-Shopee", 569_000m, 1, null),
            ("PL-2026-Q2", "GIA-DO-DUAL-ARM", "Default", 1_290_000m, 1, null),
            ("PL-2026-Q2", "GIA-DO-DUAL-ARM", "Retail-TikTok", 1_190_000m, 1, null),
            ("PL-2026-Q2", "GIA-DO-DUAL-ARM", "Retail-Shopee", 1_240_000m, 1, null),
            ("PL-2026-Q2", "BINH-GIU-NHIET-500", "Default", 269_000m, 1, null),
            ("PL-2026-Q2", "BINH-GIU-NHIET-500", "Retail-TikTok", 249_000m, 1, null),

            // B2B Wholesale MOQ 20 / 50 / 200 (Q2 Active)
            ("PL-2026-Q2", "DEN-MAN-HINH-PRO", "B2B-MOQ20", 640_000m, 20, 49),
            ("PL-2026-Q2", "DEN-MAN-HINH-PRO", "B2B-MOQ50", 590_000m, 50, 199),
            ("PL-2026-Q2", "DEN-MAN-HINH-PRO", "B2B-MOQ200", 535_000m, 200, null),
            ("PL-2026-Q2", "HUB-USBC-8IN1", "B2B-MOQ20", 435_000m, 20, 49),
            ("PL-2026-Q2", "HUB-USBC-8IN1", "B2B-MOQ50", 395_000m, 50, 199),
            ("PL-2026-Q2", "HUB-USBC-8IN1", "B2B-MOQ200", 360_000m, 200, null),
            ("PL-2026-Q2", "QUA-TANG-B2B-SET", "Default", 520_000m, 1, 19),
            ("PL-2026-Q2", "QUA-TANG-B2B-SET", "B2B-MOQ20", 450_000m, 20, 49),
            ("PL-2026-Q2", "QUA-TANG-B2B-SET", "B2B-MOQ50", 410_000m, 50, 199),
            ("PL-2026-Q2", "QUA-TANG-B2B-SET", "B2B-MOQ200", 370_000m, 200, null),

            // Dealer / Showroom VIP Pricing
            ("PL-2026-Q2", "PT-MAPHANH-GOM", "Default", 2_450_000m, 1, null),
            ("PL-2026-Q2", "PT-MAPHANH-GOM", "Dealer", 2_080_000m, 1, null),
            ("PL-2026-Q2", "PT-MAPHANH-GOM", "Showroom-VIP", 1_950_000m, 1, null),
            ("PL-2026-Q2", "PT-LOC-GIO-SF", "Default", 650_000m, 1, null),
            ("PL-2026-Q2", "PT-LOC-GIO-SF", "Dealer", 580_000m, 1, null),
            ("PL-2026-Q2", "PT-LOC-GIO-SF", "Showroom-VIP", 540_000m, 1, null),

            // Q3 Draft
            ("PL-2026-Q3", "XM-ALPHA-150", "Default", 45_900_000m, 1, null),
            ("PL-2026-Q3", "XM-ALPHA-150", "Dealer", 42_300_000m, 1, null),
            ("PL-2026-Q3", "XM-BETA-125", "Default", 32_000_000m, 1, null),
            ("PL-2026-Q3", "HY-PAL-EXC", "Default", 1_469_000_000m, 1, null),
            ("PL-2026-Q3", "HY-PAL-EXC", "Dealer", 1_395_000_000m, 1, null),
            ("PL-2026-Q3", "HUB-USBC-8IN1", "Retail-TikTok", 559_000m, 1, null),
            ("PL-2026-Q3", "DEN-MAN-HINH-PRO", "Retail-TikTok", 819_000m, 1, null),

            // Q4 Scheduled
            ("PL-2026-Q4", "HY-CUS-SPE", "Default", 945_000_000m, 1, null),
            ("PL-2026-Q4", "HY-CUS-SPE", "VIP", 895_000_000m, 1, null),
            ("PL-2026-Q4", "BH-VATCHAT-1Y", "Default", 16_900_000m, 1, null),
            ("PL-2026-Q4", "BH-VATCHAT-1Y", "VIP", 14_500_000m, 1, null)
        };

        var existingItemKeys = (await db.PriceItems
            .Where(i => i.OrgId == org)
            .Select(i => new { i.PriceListId, i.ItemCode, i.Tier, i.UomCode, i.MinQty })
            .ToListAsync())
            .Select(i => $"{i.PriceListId}|{i.ItemCode.ToUpperInvariant()}|{i.Tier.ToUpperInvariant()}|{i.UomCode.ToUpperInvariant()}|{i.MinQty}")
            .ToHashSet();

        var changed = false;
        foreach (var (listCode, itemCode, tier, price, minQty, maxQty) in rawItems)
        {
            if (!listByCode.TryGetValue(listCode, out var pl)) continue;
            costs.TryGetValue(itemCode, out var pc);
            var uom = pc?.BaseUom ?? "CAI";
            var key = $"{pl.Id}|{itemCode.ToUpperInvariant()}|{tier.ToUpperInvariant()}|{uom.ToUpperInvariant()}|{minQty}";
            if (!existingItemKeys.Contains(key))
            {
                var landed = pc?.LandedCostVnd;
                var vat = pc?.VatRatePct ?? 10m;
                var preTax = Math.Round(price / (1m + vat / 100m), 0);
                var netMargin = landed.HasValue && preTax > 0
                    ? Math.Round((preTax - landed.Value) / preTax * 100m, 2)
                    : (decimal?)null;
                var floorPrice = landed.HasValue
                    ? Math.Round(landed.Value / (1m - 0.08m) * (1m + vat / 100m), 0)
                    : (decimal?)null;
                var gStatus = !netMargin.HasValue ? "Unknown"
                    : netMargin.Value < 6m ? "FloorBreach"
                    : netMargin.Value < 14m ? "Warning"
                    : "Pass";

                db.PriceItems.Add(new PriceItem
                {
                    OrgId = org,
                    PriceListId = pl.Id,
                    ItemCode = itemCode,
                    Tier = tier,
                    Price = price,
                    UomCode = uom,
                    MinQty = minQty,
                    MaxQty = maxQty,
                    PricingStrategy = "Fixed",
                    ListPrice = price,
                    DiscountPct = 0m,
                    LandedCostSnapshot = landed,
                    ChannelBreakEvenVnd = landed.HasValue ? Math.Round(landed.Value * (1m + vat / 100m), 0) : null,
                    NetMarginPct = netMargin,
                    FloorPriceVnd = floorPrice,
                    GuardrailStatus = gStatus
                });
                existingItemKeys.Add(key);
                changed = true;
            }
        }
        if (changed) await db.SaveChangesAsync();
    }

    private static async Task SeedCompetitorsOverridesAndAuditAsync(AppDbContext db, Guid org)
    {
        var now = DateTime.UtcNow;

        if (!await db.CompetitorPrices.AnyAsync(x => x.OrgId == org))
        {
            db.CompetitorPrices.AddRange(
                new CompetitorPrice { OrgId = org, ItemCode = "DEN-MAN-HINH-PRO", CompetitorName = "TechZone Official", CompetitorChannel = "TIKTOK", ObservedListPriceVnd = 749_000m, ShippingFeeVnd = 0m, ShopVoucherVnd = 30_000m, EffectiveCompetitorPriceVnd = 719_000m, OurActivePriceVnd = 790_000m, FloorPriceVnd = 585_000m, PriceGapPct = 9.87m, PpiIndex = 109.9m, AlertStatus = "PriceWarAlert", CircuitBreakerTriggered = false, TrustScore = 95, SourceUrl = "https://shop.tiktok.vn/techzone-led-pro", CapturedAt = now.AddHours(-2), Notes = "Đối thủ tung voucher 30K giảm giá thực tế còn 719K; vẫn trên giá sàn 585K." },
                new CompetitorPrice { OrgId = org, ItemCode = "HUB-USBC-8IN1", CompetitorName = "PhuKienSo Flagship", CompetitorChannel = "SHOPEE", ObservedListPriceVnd = 365_000m, ShippingFeeVnd = 0m, ShopVoucherVnd = 25_000m, EffectiveCompetitorPriceVnd = 340_000m, OurActivePriceVnd = 569_000m, FloorPriceVnd = 398_000m, PriceGapPct = 67.35m, PpiIndex = 167.4m, AlertStatus = "CompetitorDumping", CircuitBreakerTriggered = true, TrustScore = 78, SourceUrl = "https://shopee.vn/phukienso-hub8in1", CapturedAt = now.AddHours(-4), Notes = "CẦU CHÌ KÍCH HOẠT: Đối thủ bán 340K dưới giá sàn 398K (nghi xả hàng tồn/hàng nhái). Khóa không giảm theo." },
                new CompetitorPrice { OrgId = org, ItemCode = "GIA-DO-DUAL-ARM", CompetitorName = "ErgoDesk VN", CompetitorChannel = "SHOPEE", ObservedListPriceVnd = 1_320_000m, ShippingFeeVnd = 25_000m, ShopVoucherVnd = 0m, EffectiveCompetitorPriceVnd = 1_345_000m, OurActivePriceVnd = 1_240_000m, FloorPriceVnd = 950_000m, PriceGapPct = -7.81m, PpiIndex = 92.2m, AlertStatus = "UndercutOpportunity", CircuitBreakerTriggered = false, TrustScore = 92, SourceUrl = "https://shopee.vn/ergodesk-dual", CapturedAt = now.AddHours(-6), Notes = "Giá ta đang thấp hơn đối thủ 7.8% (PPI=92.2), có dư địa tăng giá +40K tăng biên lợi nhuận." },
                new CompetitorPrice { OrgId = org, ItemCode = "BINH-GIU-NHIET-500", CompetitorName = "GiaDungXanh Mall", CompetitorChannel = "TIKTOK", ObservedListPriceVnd = 235_000m, ShippingFeeVnd = 0m, ShopVoucherVnd = 10_000m, EffectiveCompetitorPriceVnd = 225_000m, OurActivePriceVnd = 249_000m, FloorPriceVnd = 168_000m, PriceGapPct = 10.67m, PpiIndex = 110.7m, AlertStatus = "PriceWarAlert", CircuitBreakerTriggered = false, TrustScore = 90, SourceUrl = "https://shop.tiktok.vn/giadungxanh", CapturedAt = now.AddHours(-1), Notes = "Tồn kho 96 ngày — đề xuất dùng promo xả kho thay vì hạ giá niêm yết." },
                new CompetitorPrice { OrgId = org, ItemCode = "PT-MAPHANH-GOM", CompetitorName = "AutoPart SaiGon", CompetitorChannel = "SHOWROOM", ObservedListPriceVnd = 2_390_000m, ShippingFeeVnd = 0m, ShopVoucherVnd = 0m, EffectiveCompetitorPriceVnd = 2_390_000m, OurActivePriceVnd = 2_450_000m, FloorPriceVnd = 1_850_000m, PriceGapPct = 2.51m, PpiIndex = 102.5m, AlertStatus = "Normal", CircuitBreakerTriggered = false, TrustScore = 94, SourceUrl = "https://autopartsg.vn/brembo-ceramic", CapturedAt = now.AddDays(-1), Notes = "Cân bằng cạnh tranh trong vùng PPI 95-105." },
                new CompetitorPrice { OrgId = org, ItemCode = "HY-ACC-SPE", CompetitorName = "Showroom Nam Bộ", CompetitorChannel = "SHOWROOM", ObservedListPriceVnd = 562_000_000m, ShippingFeeVnd = 0m, ShopVoucherVnd = 0m, EffectiveCompetitorPriceVnd = 562_000_000m, OurActivePriceVnd = 569_000_000m, FloorPriceVnd = 524_000_000m, PriceGapPct = 1.25m, PpiIndex = 101.2m, AlertStatus = "Normal", CircuitBreakerTriggered = false, TrustScore = 96, SourceUrl = null, CapturedAt = now.AddDays(-2), Notes = "Giá thị trường tham chiếu ổn định." }
            );
            await db.SaveChangesAsync();
        }

        if (!await db.PriceOverrideRequests.AnyAsync(x => x.OrgId == org))
        {
            db.PriceOverrideRequests.AddRange(
                new PriceOverrideRequest { OrgId = org, OverrideCode = "DD-2026-0101", QuoteRefNo = "QT-MS-8842", SourceApp = "MiniSales", CustomerName = "Công ty CP Logistics Minh Anh", CustomerTierCode = "B2B-MOQ200", ChannelCode = "B2B", ItemCode = "QUA-TANG-B2B-SET", Qty = 350, StandardPriceVnd = 370_000m, RequestedPriceVnd = 345_000m, LandedCostSnapshotVnd = 250_000m, ProjectedNetMarginPct = 20.1m, BreachSeverity = "BelowTarget", ReasonCode = "COMPETITOR_MATCH", CompetitorQuoteNote = "Đối thủ chào 348K cho lô 350 bộ", Status = "PendingL1", RequestedBy = "sales.b2b@minipricing.vn", SlaDeadlineAt = now.AddHours(3), CreatedAt = now.AddHours(-1) },
                new PriceOverrideRequest { OrgId = org, OverrideCode = "DD-2026-0102", QuoteRefNo = "QT-SR-2049", SourceApp = "MiniShowroom", CustomerName = "Tập đoàn Vận tải Sao Đỏ (Lô 10 xe)", CustomerTierCode = "VIP", ChannelCode = "SHOWROOM", ItemCode = "HY-ACC-SPE", Qty = 10, StandardPriceVnd = 525_000_000m, RequestedPriceVnd = 508_000_000m, LandedCostSnapshotVnd = 456_500_000m, ProjectedNetMarginPct = 1.1m, BreachSeverity = "BelowFloor", ReasonCode = "FLEET_VOLUME_DEAL", CompetitorQuoteNote = "Đơn hàng lô 10 xe + ký gói bảo dưỡng 3 năm", Status = "PendingL2", RequestedBy = "fleet.mgr@minishowroom.vn", SlaDeadlineAt = now.AddHours(6), CreatedAt = now.AddHours(-2) },
                new PriceOverrideRequest { OrgId = org, OverrideCode = "DD-2026-0100", QuoteRefNo = "QT-MS-8810", SourceApp = "MiniSales", CustomerName = "Đại lý Hưng Thịnh Miền Trung", CustomerTierCode = "Dealer", ChannelCode = "DEALER", ItemCode = "PT-MAPHANH-GOM", Qty = 40, StandardPriceVnd = 2_080_000m, RequestedPriceVnd = 1_960_000m, LandedCostSnapshotVnd = 1_473_000m, ProjectedNetMarginPct = 18.7m, BreachSeverity = "BelowTarget", ReasonCode = "QUARTERLY_COMMIT", CompetitorQuoteNote = "Cam kết đạt 120% sản lượng quý 2", Status = "Approved", RequestedBy = "dealer.rep@minipricing.vn", ApproverId = "sales.mgr@minipricing.vn", SlaDeadlineAt = now.AddDays(-1), OverrideToken = "OVR-2026-9A4F2C", TokenExpiresAt = now.AddHours(48), DecisionNote = "Duyệt theo cam kết doanh số quý 2", CreatedAt = now.AddDays(-2), DecidedAt = now.AddDays(-1) }
            );
            await db.SaveChangesAsync();
        }

        if (!await db.PriceAuditLogs.AnyAsync(x => x.OrgId == org))
        {
            db.PriceAuditLogs.AddRange(
                new PriceAuditLog { OrgId = org, EntityName = "PriceList", EntityId = "PL-2026-Q2", PriceListCode = "PL-2026-Q2", Action = "ACTIVATE_LIST", ItemCode = "*", ChannelCode = "ALL", Tier = "All", OldPriceVnd = null, NewPriceVnd = null, DeltaPct = null, ActorId = "cfo@minipricing.vn", ActorRole = "FinanceDirector", Reason = "Ban hành chính thức Bảng giá Đa kênh Q2/2026 sau kiểm tra Margin Guardrail", CreatedAt = now.AddDays(-30) },
                new PriceAuditLog { OrgId = org, EntityName = "PriceItem", EntityId = "XM-ALPHA-150", PriceListCode = "PL-2026-Q2", Action = "UPDATE_PRICE", ItemCode = "XM-ALPHA-150", ChannelCode = "SHOWROOM", Tier = "Default", OldPriceVnd = 42_500_000m, NewPriceVnd = 44_900_000m, DeltaPct = 5.65m, ActorId = "pricing.lead@minipricing.vn", ActorRole = "PricingAnalyst", Reason = "Điều chỉnh theo giá vốn nhập khẩu linh kiện mới Q2", CreatedAt = now.AddDays(-28) },
                new PriceAuditLog { OrgId = org, EntityName = "PriceItem", EntityId = "HY-ACC-SPE", PriceListCode = "PL-2026-Q2", Action = "UPDATE_PRICE", ItemCode = "HY-ACC-SPE", ChannelCode = "SHOWROOM", Tier = "Default", OldPriceVnd = 529_000_000m, NewPriceVnd = 569_000_000m, DeltaPct = 7.56m, ActorId = "pricing.lead@minipricing.vn", ActorRole = "PricingAnalyst", Reason = "Phiên bản nâng cấp 2026 + Gói an toàn chủ động", CreatedAt = now.AddDays(-25) },
                new PriceAuditLog { OrgId = org, EntityName = "PriceOverrideRequest", EntityId = "DD-2026-0100", PriceListCode = "PL-2026-Q2", Action = "DEAL_DESK_APPROVE", ItemCode = "PT-MAPHANH-GOM", ChannelCode = "DEALER", Tier = "Dealer", OldPriceVnd = 2_080_000m, NewPriceVnd = 1_960_000m, DeltaPct = -5.77m, ActorId = "sales.mgr@minipricing.vn", ActorRole = "ChannelSalesManager", Reason = "Cấp OverrideToken OVR-2026-9A4F2C cho Đại lý Hưng Thịnh", CreatedAt = now.AddDays(-1) },
                new PriceAuditLog { OrgId = org, EntityName = "CompetitorPrice", EntityId = "HUB-USBC-8IN1", PriceListCode = "PL-2026-Q2", Action = "CIRCUIT_BREAKER", ItemCode = "HUB-USBC-8IN1", ChannelCode = "SHOPEE", Tier = "Retail-Shopee", OldPriceVnd = 569_000m, NewPriceVnd = 340_000m, DeltaPct = -40.25m, ActorId = "repricing-guard", ActorRole = "System", Reason = "Chặn tự động giảm giá theo đối thủ bán phá giá dưới Floor 398,000đ", CreatedAt = now.AddHours(-4) }
            );
            await db.SaveChangesAsync();
        }
    }
}
