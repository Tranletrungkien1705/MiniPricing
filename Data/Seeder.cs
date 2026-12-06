using Microsoft.EntityFrameworkCore;
using MiniPricing.Models;

namespace MiniPricing.Data;

public static class Seeder
{
    public static async Task SeedAsync(AppDbContext db)
    {
        await db.Database.EnsureCreatedAsync();
        if (!await db.Orgs.AnyAsync(o => o.Id == TenantContext.DefaultOrgId))
        {
            db.Orgs.Add(new Org { Id = TenantContext.DefaultOrgId, Name = "Doanh nghiệp Chuẩn — Quản trị Giá", ApiKey = "demo-pricing" });
            await db.SaveChangesAsync();
        }

        if (!await db.PriceLists.AnyAsync(p => p.OrgId == TenantContext.DefaultOrgId))
        {
            var t = DateTime.Today;
            var q1 = new PriceList
            {
                OrgId = TenantContext.DefaultOrgId, Code = "PL-2026-Q1", Name = "Bảng giá Niêm yết Quý 1/2026",
                EffectiveFrom = t.AddDays(-120), EffectiveTo = t.AddDays(-31), Status = "Expired"
            };
            var q2 = new PriceList
            {
                OrgId = TenantContext.DefaultOrgId, Code = "PL-2026-Q2", Name = "Bảng giá Niêm yết & Đại lý Q2/2026",
                EffectiveFrom = t.AddDays(-30), EffectiveTo = t.AddDays(60), Status = "Active"
            };
            var q3 = new PriceList
            {
                OrgId = TenantContext.DefaultOrgId, Code = "PL-2026-Q3", Name = "Bảng giá Dự kiến Quý 3/2026",
                EffectiveFrom = t.AddDays(61), EffectiveTo = t.AddDays(150), Status = "Draft"
            };
            db.PriceLists.AddRange(q1, q2, q3);
            await db.SaveChangesAsync();

            var org = TenantContext.DefaultOrgId;
            db.PriceItems.AddRange(
                new PriceItem { OrgId = org, PriceListId = q1.Id, ItemCode = "XM-ALPHA-150", Tier = "Default", Price = 42_500_000 },
                new PriceItem { OrgId = org, PriceListId = q1.Id, ItemCode = "XM-ALPHA-150", Tier = "Dealer", Price = 39_800_000 },
                new PriceItem { OrgId = org, PriceListId = q2.Id, ItemCode = "XM-ALPHA-150", Tier = "Default", Price = 44_900_000 },
                new PriceItem { OrgId = org, PriceListId = q2.Id, ItemCode = "XM-ALPHA-150", Tier = "Dealer", Price = 41_500_000 },
                new PriceItem { OrgId = org, PriceListId = q2.Id, ItemCode = "XM-ALPHA-150", Tier = "VIP", Price = 40_200_000 },
                new PriceItem { OrgId = org, PriceListId = q2.Id, ItemCode = "XM-BETA-125", Tier = "Default", Price = 31_200_000 },
                new PriceItem { OrgId = org, PriceListId = q2.Id, ItemCode = "XM-BETA-125", Tier = "Dealer", Price = 28_900_000 },
                new PriceItem { OrgId = org, PriceListId = q2.Id, ItemCode = "XM-PRO-300", Tier = "Default", Price = 89_000_000 },
                new PriceItem { OrgId = org, PriceListId = q2.Id, ItemCode = "XM-PRO-300", Tier = "VIP", Price = 82_500_000 },
                new PriceItem { OrgId = org, PriceListId = q2.Id, ItemCode = "PT-LOC-01", Tier = "Default", Price = 285_000 },
                new PriceItem { OrgId = org, PriceListId = q2.Id, ItemCode = "PT-DAU-02", Tier = "Default", Price = 420_000 },
                new PriceItem { OrgId = org, PriceListId = q3.Id, ItemCode = "XM-ALPHA-150", Tier = "Default", Price = 45_900_000 },
                new PriceItem { OrgId = org, PriceListId = q3.Id, ItemCode = "XM-ALPHA-150", Tier = "Dealer", Price = 42_300_000 },
                new PriceItem { OrgId = org, PriceListId = q3.Id, ItemCode = "XM-BETA-125", Tier = "Default", Price = 32_000_000 }
            );
            await db.SaveChangesAsync();
        }
    }
}
