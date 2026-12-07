using Microsoft.EntityFrameworkCore;
using MiniPricing.Models;

namespace MiniPricing.Data;

public static class Seeder
{
    public static async Task SeedAsync(AppDbContext db)
    {
        await db.Database.EnsureCreatedAsync();

        var org = TenantContext.DefaultOrgId;
        if (!await db.Orgs.AnyAsync(o => o.Id == org))
        {
            db.Orgs.Add(new Org { Id = org, Name = "Doanh nghiệp Chuẩn — Quản trị Giá", ApiKey = "demo-pricing" });
            await db.SaveChangesAsync();
        }

        // Seed idempotent 4 bảng giá (Active, Draft, Scheduled, Expired) — kiểm tra theo Code để chạy an toàn trên DB đã có dữ liệu
        var t = DateTime.Today;
        var seedLists = new List<PriceList>
        {
            new() { OrgId = org, Code = "PL-2026-Q1", Name = "Bảng giá Niêm yết Quý 1/2026", EffectiveFrom = t.AddDays(-120), EffectiveTo = t.AddDays(-31), Status = "Expired" },
            new() { OrgId = org, Code = "PL-2026-Q2", Name = "Bảng giá Niêm yết & Đại lý Q2/2026", EffectiveFrom = t.AddDays(-30), EffectiveTo = t.AddDays(60), Status = "Active" },
            new() { OrgId = org, Code = "PL-2026-Q3", Name = "Bảng giá Dự kiến Quý 3/2026", EffectiveFrom = t.AddDays(61), EffectiveTo = t.AddDays(150), Status = "Draft" },
            new() { OrgId = org, Code = "PL-2026-Q4", Name = "Bảng giá Chiến dịch Cuối năm Q4/2026", EffectiveFrom = t.AddDays(151), EffectiveTo = t.AddDays(240), Status = "Scheduled" }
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

        // Seed idempotent 26+ dòng đơn giá xe ô tô, phụ tùng & dịch vụ bảo dưỡng theo hạng (Default / Dealer / VIP)
        var rawItems = new (string ListCode, string ItemCode, string Tier, decimal Price)[]
        {
            // Bảng giá Q1 (Expired)
            ("PL-2026-Q1", "XM-ALPHA-150", "Default", 42_500_000m),
            ("PL-2026-Q1", "XM-ALPHA-150", "Dealer", 39_800_000m),
            ("PL-2026-Q1", "HY-ACC-SPE", "Default", 529_000_000m),
            ("PL-2026-Q1", "HY-ACC-SPE", "Dealer", 502_000_000m),

            // Bảng giá Q2 (Active)
            ("PL-2026-Q2", "XM-ALPHA-150", "Default", 44_900_000m),
            ("PL-2026-Q2", "XM-ALPHA-150", "Dealer", 41_500_000m),
            ("PL-2026-Q2", "XM-ALPHA-150", "VIP", 40_200_000m),
            ("PL-2026-Q2", "XM-BETA-125", "Default", 31_200_000m),
            ("PL-2026-Q2", "XM-BETA-125", "Dealer", 28_900_000m),
            ("PL-2026-Q2", "XM-PRO-300", "Default", 89_000_000m),
            ("PL-2026-Q2", "XM-PRO-300", "VIP", 82_500_000m),
            ("PL-2026-Q2", "HY-ACC-SPE", "Default", 569_000_000m),
            ("PL-2026-Q2", "HY-ACC-SPE", "Dealer", 538_000_000m),
            ("PL-2026-Q2", "HY-ACC-SPE", "VIP", 525_000_000m),
            ("PL-2026-Q2", "HY-CRE-PRE", "Default", 650_000_000m),
            ("PL-2026-Q2", "HY-CRE-PRE", "Dealer", 618_000_000m),
            ("PL-2026-Q2", "HY-TUC-SPE", "Default", 859_000_000m),
            ("PL-2026-Q2", "HY-TUC-SPE", "Dealer", 816_000_000m),
            ("PL-2026-Q2", "HY-SF25-CAL", "Default", 1_365_000_000m),
            ("PL-2026-Q2", "HY-SF25-CAL", "VIP", 1_280_000_000m),
            ("PL-2026-Q2", "PT-LOC-01", "Default", 285_000m),
            ("PL-2026-Q2", "PT-DAU-02", "Default", 420_000m),
            ("PL-2026-Q2", "PT-ACQUY-60AH", "Default", 3_850_000m),
            ("PL-2026-Q2", "PT-ACQUY-60AH", "Dealer", 3_350_000m),
            ("PL-2026-Q2", "DV-BD-10K", "Default", 1_280_000m),
            ("PL-2026-Q2", "DV-BD-40K", "Default", 4_850_000m),
            ("PL-2026-Q2", "DV-BD-40K", "VIP", 4_120_000m),

            // Bảng giá Q3 (Draft)
            ("PL-2026-Q3", "XM-ALPHA-150", "Default", 45_900_000m),
            ("PL-2026-Q3", "XM-ALPHA-150", "Dealer", 42_300_000m),
            ("PL-2026-Q3", "XM-BETA-125", "Default", 32_000_000m),
            ("PL-2026-Q3", "HY-PAL-EXC", "Default", 1_469_000_000m),
            ("PL-2026-Q3", "HY-PAL-EXC", "Dealer", 1_395_000_000m),

            // Bảng giá Q4 (Scheduled)
            ("PL-2026-Q4", "HY-CUS-SPE", "Default", 945_000_000m),
            ("PL-2026-Q4", "HY-CUS-SPE", "VIP", 895_000_000m),
            ("PL-2026-Q4", "BH-VATCHAT-1Y", "Default", 16_900_000m),
            ("PL-2026-Q4", "BH-VATCHAT-1Y", "VIP", 14_500_000m)
        };

        var existingItemKeys = (await db.PriceItems
            .Where(i => i.OrgId == org)
            .Select(i => new { i.PriceListId, i.ItemCode, i.Tier })
            .ToListAsync())
            .Select(i => $"{i.PriceListId}|{i.ItemCode.ToUpperInvariant()}|{i.Tier.ToUpperInvariant()}")
            .ToHashSet();

        var itemsChanged = false;
        foreach (var (listCode, itemCode, tier, price) in rawItems)
        {
            if (!listByCode.TryGetValue(listCode, out var pl)) continue;
            var key = $"{pl.Id}|{itemCode.ToUpperInvariant()}|{tier.ToUpperInvariant()}";
            if (!existingItemKeys.Contains(key))
            {
                db.PriceItems.Add(new PriceItem
                {
                    OrgId = org,
                    PriceListId = pl.Id,
                    ItemCode = itemCode,
                    Tier = tier,
                    Price = price
                });
                existingItemKeys.Add(key);
                itemsChanged = true;
            }
        }
        if (itemsChanged) await db.SaveChangesAsync();
    }
}
