using Microsoft.EntityFrameworkCore;
using MiniPricing.Data;
using MiniPricing.Models;

namespace MiniPricing.Services;

public record CreateListDto(string Code, string Name, DateTime EffectiveFrom, DateTime? EffectiveTo);
public record SetPriceDto(string ItemCode, string? Tier, decimal Price);
public record CloneListDto(string NewCode, string? NewName, DateTime EffectiveFrom, DateTime? EffectiveTo);

public interface IPricingService
{
    Task<object> CreateListAsync(CreateListDto dto);
    Task<object> ListAsync();
    Task<object> DashboardAsync();
    Task<object?> SetPriceAsync(string code, SetPriceDto dto);
    Task<bool> DeleteItemAsync(string code, string itemCode, string tier);
    Task<object?> ActivateAsync(string code);
    Task<object?> CloneToDraftAsync(string sourceCode, CloneListDto dto);
    Task<object?> ItemsAsync(string code);
    Task<object> ResolvePriceAsync(string item, string? tier, string? date);
}

public sealed class PricingService(AppDbContext db, ITenantContext tenant) : IPricingService
{
    private Guid Org => tenant.OrgId;

    public async Task<object> CreateListAsync(CreateListDto dto)
    {
        var code = dto.Code.Trim().ToUpperInvariant();
        if (string.IsNullOrWhiteSpace(code)) throw new InvalidOperationException("Cần mã bảng giá.");
        if (string.IsNullOrWhiteSpace(dto.Name)) throw new InvalidOperationException("Cần tên bảng giá.");
        if (dto.EffectiveTo.HasValue && dto.EffectiveTo.Value.Date < dto.EffectiveFrom.Date)
            throw new InvalidOperationException("Ngày kết thúc hiệu lực phải lớn hơn hoặc bằng ngày bắt đầu.");
        if (await db.PriceLists.AnyAsync(x => x.OrgId == Org && x.Code == code))
            throw new InvalidOperationException($"Bảng giá {code} đã tồn tại.");
        var l = new PriceList { OrgId = Org, Code = code, Name = dto.Name.Trim(), EffectiveFrom = dto.EffectiveFrom, EffectiveTo = dto.EffectiveTo, Status = "Draft" };
        db.PriceLists.Add(l);
        await db.SaveChangesAsync();
        return new { l.Code, l.Name, l.EffectiveFrom, l.EffectiveTo, l.Status };
    }

    public async Task<object> ListAsync()
    {
        var items = await db.PriceLists.Where(x => x.OrgId == Org).OrderByDescending(x => x.Id).Select(x => new
        {
            x.Code, x.Name, x.EffectiveFrom, x.EffectiveTo, x.Status,
            items = db.PriceItems.Count(p => p.OrgId == Org && p.PriceListId == x.Id)
        }).ToListAsync();
        return new { count = items.Count, items };
    }

    public async Task<object> DashboardAsync()
    {
        var lists = await db.PriceLists.Where(x => x.OrgId == Org).OrderByDescending(x => x.Id).ToListAsync();
        var items = await db.PriceItems.Where(x => x.OrgId == Org).ToListAsync();
        var tierBreakdown = items.GroupBy(i => i.Tier)
            .Select(g => new { tier = g.Key, count = g.Count(), avgPrice = Math.Round(g.Average(x => x.Price), 0) })
            .OrderByDescending(x => x.count).ToList();
        var listDtos = lists.Select(l => new
        {
            l.Code, l.Name, l.EffectiveFrom, l.EffectiveTo, l.Status,
            items = items.Count(i => i.PriceListId == l.Id)
        }).ToList();

        return new
        {
            totalLists = lists.Count,
            activeLists = lists.Count(l => l.Status == "Active"),
            draftLists = lists.Count(l => l.Status == "Draft"),
            expiredLists = lists.Count(l => l.Status == "Expired"),
            totalItems = items.Count,
            distinctSkus = items.Select(i => i.ItemCode).Distinct().Count(),
            tierBreakdown,
            lists = listDtos
        };
    }

    private async Task<PriceList?> Get(string code)
    {
        code = code.Trim().ToUpperInvariant();
        return await db.PriceLists.FirstOrDefaultAsync(x => x.OrgId == Org && x.Code == code);
    }

    public async Task<object?> SetPriceAsync(string code, SetPriceDto dto)
    {
        var l = await Get(code);
        if (l is null) return null;
        if (l.Status != "Draft")
            throw new InvalidOperationException($"Bảng giá {l.Code} đang ở trạng thái {l.Status} — không thể sửa giá trực tiếp. Chỉ sửa được khi ở Draft (tạo bảng giá mới rồi Activate để thay thế).");
        if (dto.Price <= 0)
            throw new InvalidOperationException("Đơn giá phải lớn hơn 0 VND.");
        var item = dto.ItemCode.Trim().ToUpperInvariant();
        var tier = string.IsNullOrWhiteSpace(dto.Tier) ? "Default" : dto.Tier!.Trim();
        var pi = await db.PriceItems.FirstOrDefaultAsync(x => x.OrgId == Org && x.PriceListId == l.Id && x.ItemCode == item && x.Tier == tier);
        if (pi is null) { pi = new PriceItem { OrgId = Org, PriceListId = l.Id, ItemCode = item, Tier = tier, Price = dto.Price }; db.PriceItems.Add(pi); }
        else pi.Price = dto.Price;
        await db.SaveChangesAsync();
        return new { list = l.Code, pi.ItemCode, pi.Tier, pi.Price };
    }

    public async Task<bool> DeleteItemAsync(string code, string itemCode, string tier)
    {
        var l = await Get(code);
        if (l is null) return false;
        if (l.Status != "Draft")
            throw new InvalidOperationException($"Bảng giá {l.Code} đang ở trạng thái {l.Status}, chỉ xóa dòng giá khi ở Draft.");
        var ic = itemCode.Trim().ToUpperInvariant();
        var tr = string.IsNullOrWhiteSpace(tier) ? "Default" : tier.Trim();
        var pi = await db.PriceItems.FirstOrDefaultAsync(x => x.OrgId == Org && x.PriceListId == l.Id && x.ItemCode == ic && x.Tier == tr);
        if (pi is null) return false;
        db.PriceItems.Remove(pi);
        await db.SaveChangesAsync();
        return true;
    }

    // Kích hoạt bảng giá + tự Expire các bảng Active bị chồng hiệu lực (cùng org).
    public async Task<object?> ActivateAsync(string code)
    {
        using var tx = await db.Database.BeginTransactionAsync();
        var l = await Get(code);
        if (l is null) return null;
        l.Status = "Active";
        var others = await db.PriceLists.Where(x => x.OrgId == Org && x.Status == "Active" && x.Id != l.Id).ToListAsync();
        foreach (var o in others)
            if (o.EffectiveFrom.Date <= (l.EffectiveTo?.Date ?? DateTime.MaxValue.Date) && (o.EffectiveTo?.Date ?? DateTime.MaxValue.Date) >= l.EffectiveFrom.Date)
                o.Status = "Expired";   // chồng hiệu lực → bản mới thắng
        await db.SaveChangesAsync();
        await tx.CommitAsync();
        return new { l.Code, l.Status, expiredOverlaps = others.Count(o => o.Status == "Expired") };
    }

    public async Task<object?> CloneToDraftAsync(string sourceCode, CloneListDto dto)
    {
        var src = await Get(sourceCode);
        if (src is null) return null;
        var newCode = dto.NewCode.Trim().ToUpperInvariant();
        if (string.IsNullOrWhiteSpace(newCode)) throw new InvalidOperationException("Cần mã bảng giá mới.");
        if (dto.EffectiveTo.HasValue && dto.EffectiveTo.Value.Date < dto.EffectiveFrom.Date)
            throw new InvalidOperationException("Ngày kết thúc hiệu lực phải >= ngày bắt đầu.");
        if (await db.PriceLists.AnyAsync(x => x.OrgId == Org && x.Code == newCode))
            throw new InvalidOperationException($"Bảng giá {newCode} đã tồn tại.");

        using var tx = await db.Database.BeginTransactionAsync();
        var clone = new PriceList
        {
            OrgId = Org, Code = newCode,
            Name = string.IsNullOrWhiteSpace(dto.NewName) ? $"{src.Name} (Bản sao)" : dto.NewName!.Trim(),
            EffectiveFrom = dto.EffectiveFrom, EffectiveTo = dto.EffectiveTo, Status = "Draft"
        };
        db.PriceLists.Add(clone);
        await db.SaveChangesAsync();

        var srcItems = await db.PriceItems.Where(x => x.OrgId == Org && x.PriceListId == src.Id).ToListAsync();
        foreach (var it in srcItems)
            db.PriceItems.Add(new PriceItem { OrgId = Org, PriceListId = clone.Id, ItemCode = it.ItemCode, Tier = it.Tier, Price = it.Price });
        await db.SaveChangesAsync();
        await tx.CommitAsync();
        return new { clone.Code, clone.Name, clone.EffectiveFrom, clone.EffectiveTo, clone.Status, items = srcItems.Count };
    }

    public async Task<object?> ItemsAsync(string code)
    {
        var l = await Get(code);
        if (l is null) return null;
        var items = await db.PriceItems.Where(x => x.OrgId == Org && x.PriceListId == l.Id).OrderBy(x => x.ItemCode).ThenBy(x => x.Tier)
            .Select(x => new { x.ItemCode, x.Tier, x.Price }).ToListAsync();
        return new { list = l.Code, l.Name, l.EffectiveFrom, l.EffectiveTo, l.Status, count = items.Count, items };
    }

    // Tra giá: bảng Active phủ ngày → giá theo tier (fallback Default nếu tier không có).
    public async Task<object> ResolvePriceAsync(string item, string? tier, string? date)
    {
        if (string.IsNullOrWhiteSpace(item))
            return new { found = false, item = "", tier = tier ?? "Default", date = DateTime.Now.ToString("yyyy-MM-dd") };
        item = item.Trim().ToUpperInvariant();
        var requestedTier = string.IsNullOrWhiteSpace(tier) ? "Default" : tier!.Trim();
        var at = DateTime.TryParse(date, out var d) ? d.Date : DateTime.Now.Date;
        var allActive = await db.PriceLists.Where(x => x.OrgId == Org && x.Status == "Active")
            .OrderByDescending(x => x.EffectiveFrom).ToListAsync();
        var lists = allActive.Where(x => x.EffectiveFrom.Date <= at && (x.EffectiveTo == null || x.EffectiveTo.Value.Date >= at)).ToList();
        foreach (var l in lists)
        {
            var pi = await db.PriceItems.FirstOrDefaultAsync(x => x.OrgId == Org && x.PriceListId == l.Id && x.ItemCode == item && x.Tier == requestedTier)
                  ?? await db.PriceItems.FirstOrDefaultAsync(x => x.OrgId == Org && x.PriceListId == l.Id && x.ItemCode == item && x.Tier == "Default");
            if (pi != null)
                return new
                {
                    found = true, item, requestedTier, tier = pi.Tier,
                    fallbackToDefault = !string.Equals(pi.Tier, requestedTier, StringComparison.OrdinalIgnoreCase),
                    price = pi.Price, priceList = l.Code, priceListName = l.Name, date = at.ToString("yyyy-MM-dd")
                };
        }
        return new { found = false, item, requestedTier, tier = requestedTier, date = at.ToString("yyyy-MM-dd") };
    }
}
