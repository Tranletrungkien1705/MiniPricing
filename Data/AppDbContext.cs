using Microsoft.EntityFrameworkCore;
using MiniPricing.Models;

namespace MiniPricing.Data;

public sealed class AppDbContext(DbContextOptions<AppDbContext> opt) : DbContext(opt)
{
    public DbSet<Org> Orgs => Set<Org>();
    public DbSet<PriceList> PriceLists => Set<PriceList>();
    public DbSet<PriceItem> PriceItems => Set<PriceItem>();
    public DbSet<ProductCost> ProductCosts => Set<ProductCost>();
    public DbSet<CustomerTier> CustomerTiers => Set<CustomerTier>();
    public DbSet<VolumeBracket> VolumeBrackets => Set<VolumeBracket>();
    public DbSet<SalesChannelFee> SalesChannelFees => Set<SalesChannelFee>();
    public DbSet<MarginGuardrail> MarginGuardrails => Set<MarginGuardrail>();
    public DbSet<TaxRule> TaxRules => Set<TaxRule>();
    public DbSet<PromotionCampaign> PromotionCampaigns => Set<PromotionCampaign>();
    public DbSet<CompetitorPrice> CompetitorPrices => Set<CompetitorPrice>();
    public DbSet<PriceOverrideRequest> PriceOverrideRequests => Set<PriceOverrideRequest>();
    public DbSet<PriceAuditLog> PriceAuditLogs => Set<PriceAuditLog>();
    public DbSet<PriceScenario> PriceScenarios => Set<PriceScenario>();
    public DbSet<DynamicPricingRule> DynamicPricingRules => Set<DynamicPricingRule>();
    public DbSet<PriceSyncOutbox> PriceSyncOutboxes => Set<PriceSyncOutbox>();
    public DbSet<ApprovalMatrixRule> ApprovalMatrixRules => Set<ApprovalMatrixRule>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<Org>().HasIndex(x => x.ApiKey).IsUnique();
        b.Entity<PriceList>().HasIndex(x => new { x.OrgId, x.Code }).IsUnique();
        b.Entity<PriceItem>().HasIndex(x => new { x.OrgId, x.PriceListId, x.ItemCode, x.Tier, x.UomCode, x.MinQty }).IsUnique();
        b.Entity<ProductCost>().HasIndex(x => new { x.OrgId, x.ItemCode }).IsUnique();
        b.Entity<CustomerTier>().HasIndex(x => new { x.OrgId, x.TierCode }).IsUnique();
        b.Entity<VolumeBracket>().HasIndex(x => new { x.OrgId, x.BracketCode }).IsUnique();
        b.Entity<SalesChannelFee>().HasIndex(x => new { x.OrgId, x.ChannelCode }).IsUnique();
        b.Entity<MarginGuardrail>().HasIndex(x => new { x.OrgId, x.RuleCode }).IsUnique();
        b.Entity<TaxRule>().HasIndex(x => new { x.OrgId, x.TaxCode }).IsUnique();
        b.Entity<PromotionCampaign>().HasIndex(x => new { x.OrgId, x.PromoCode }).IsUnique();
        b.Entity<PriceOverrideRequest>().HasIndex(x => new { x.OrgId, x.OverrideCode }).IsUnique();
        b.Entity<CompetitorPrice>().HasIndex(x => new { x.OrgId, x.ItemCode, x.CompetitorChannel });
        b.Entity<PriceAuditLog>().HasIndex(x => new { x.OrgId, x.CreatedAt });
        b.Entity<PriceScenario>().HasIndex(x => new { x.OrgId, x.ScenarioCode }).IsUnique();
        b.Entity<DynamicPricingRule>().HasIndex(x => new { x.OrgId, x.RuleCode }).IsUnique();
        b.Entity<PriceSyncOutbox>().HasIndex(x => new { x.OrgId, x.OutboxCode }).IsUnique();
        b.Entity<ApprovalMatrixRule>().HasIndex(x => new { x.OrgId, x.MatrixCode }).IsUnique();
    }
}
