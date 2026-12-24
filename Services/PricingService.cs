using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MiniPricing.Data;
using MiniPricing.Models;

namespace MiniPricing.Services;

public record CreateListDto(
    string Code,
    string Name,
    DateTime EffectiveFrom,
    DateTime? EffectiveTo,
    string? ListType = "Base",
    string? ChannelCode = null,
    string? CustomerTierCode = null,
    string? RegionCode = "VN-ALL",
    bool TaxIncluded = true,
    int Priority = 100,
    string? Notes = null);

public record SetPriceDto(
    string ItemCode,
    string? Tier,
    decimal Price,
    string? UomCode = null,
    int MinQty = 1,
    int? MaxQty = null,
    string? PricingStrategy = "Fixed",
    decimal DiscountPct = 0m,
    bool ConfirmExtremeVariance = false);

public record CloneListDto(string NewCode, string? NewName, DateTime EffectiveFrom, DateTime? EffectiveTo);

public record SimulatorRequestDto(
    string ItemCode,
    string? ChannelCode,
    string? CustomerTierCode,
    int Qty = 1,
    decimal PromoPct = 0m,
    decimal PromoFixedVnd = 0m,
    decimal? CustomUnitPriceVnd = null,
    decimal? CustomLandedCostVnd = null,
    string? Date = null);

public sealed class GuardrailBlockedException(string message, object details) : InvalidOperationException(message)
{
    public object Details { get; } = details;
}

public interface IPricingService
{
    Task<object> CreateListAsync(CreateListDto dto, string actor = "system");
    Task<object> ListAsync();
    Task<object> DashboardAsync();
    Task<object> PriceChangesAsync();
    Task<object?> SetPriceAsync(string code, SetPriceDto dto, string actor = "system");
    Task<bool> DeleteItemAsync(string code, string itemCode, string tier, string? uomCode = null, int? minQty = null, string actor = "system");
    Task<object?> SimulatePriceListAsync(string code, string actor = "system");
    Task<object?> SubmitForApprovalAsync(string code, string actor = "system");
    Task<object?> ApprovePriceListAsync(string code, string actor, IEnumerable<string> roles, bool activateNow = true, string? note = null);
    Task<object?> RejectPriceListAsync(string code, string actor, string reason);
    Task<object?> ActivateAsync(string code, string actor = "system");
    Task<object?> SuspendPriceListAsync(string code, string actor, string reason, bool rollbackPrevious = true);
    Task<object?> ArchivePriceListAsync(string code, string actor = "system");
    Task<object?> CloneToDraftAsync(string sourceCode, CloneListDto dto, string actor = "system");
    Task<object?> ItemsAsync(string code);
    Task<object> ResolvePriceAsync(string item, string? tier, string? date, int qty = 1, string? channel = null);
    Task<object> SimulateDynamicPriceAsync(SimulatorRequestDto req);
}

public sealed class PricingService(AppDbContext db, ITenantContext tenant) : IPricingService
{
    private Guid Org => tenant.OrgId;

    public async Task<object> CreateListAsync(CreateListDto dto, string actor = "system")
    {
        var code = (dto.Code ?? "").Trim().ToUpperInvariant();
        if (code.Length == 0) throw new InvalidOperationException("Cần mã bảng giá.");
        if (string.IsNullOrWhiteSpace(dto.Name)) throw new InvalidOperationException("Cần tên bảng giá.");
        if (dto.EffectiveTo.HasValue && dto.EffectiveTo.Value.Date < dto.EffectiveFrom.Date)
            throw new InvalidOperationException("Ngày kết thúc hiệu lực phải lớn hơn hoặc bằng ngày bắt đầu.");
        if (await db.PriceLists.AnyAsync(x => x.OrgId == Org && x.Code == code))
            throw new InvalidOperationException($"Bảng giá {code} đã tồn tại.");

        var l = new PriceList
        {
            OrgId = Org,
            Code = code,
            Name = dto.Name.Trim(),
            ListType = string.IsNullOrWhiteSpace(dto.ListType) ? "Base" : dto.ListType!.Trim(),
            ChannelCode = string.IsNullOrWhiteSpace(dto.ChannelCode) ? null : dto.ChannelCode!.Trim().ToUpperInvariant(),
            CustomerTierCode = string.IsNullOrWhiteSpace(dto.CustomerTierCode) ? null : dto.CustomerTierCode!.Trim(),
            RegionCode = string.IsNullOrWhiteSpace(dto.RegionCode) ? "VN-ALL" : dto.RegionCode!.Trim().ToUpperInvariant(),
            TaxIncluded = dto.TaxIncluded,
            Priority = dto.Priority > 0 ? dto.Priority : 100,
            EffectiveFrom = dto.EffectiveFrom,
            EffectiveTo = dto.EffectiveTo,
            Status = "Draft",
            CreatedBy = actor,
            Notes = dto.Notes?.Trim()
        };
        db.PriceLists.Add(l);
        await db.SaveChangesAsync();
        await WriteAuditAsync("PriceList", l.Code, l.Code, "CREATE_LIST", null, l.ChannelCode, l.CustomerTierCode, null, null, actor, "Created draft price list");
        return ToListSummary(l, 0, 0, 0, null);
    }

    public async Task<object> ListAsync()
    {
        var lists = await db.PriceLists.AsNoTracking().Where(x => x.OrgId == Org).OrderByDescending(x => x.Id).ToListAsync();
        var allItems = await db.PriceItems.AsNoTracking().Where(p => p.OrgId == Org).ToListAsync();
        var byList = allItems.GroupBy(i => i.PriceListId).ToDictionary(g => g.Key, g => g.ToList());

        var items = lists.Select(x =>
        {
            byList.TryGetValue(x.Id, out var li);
            li ??= [];
            var breaches = li.Count(i => i.GuardrailStatus is "FloorBreach" or "CriticalLoss");
            var warnings = li.Count(i => i.GuardrailStatus == "Warning");
            var margins = li.Where(i => i.NetMarginPct.HasValue).Select(i => i.NetMarginPct!.Value).ToList();
            decimal? avgMargin = margins.Count > 0 ? Math.Round(margins.Average(), 2) : null;
            return ToListSummary(x, li.Count, breaches, warnings, avgMargin);
        }).ToList();

        return new { count = items.Count, items };
    }

    /// <summary>Số lần tăng, giảm giá trong 8 tuần gần nhất và các lần đổi giá mới nhất.</summary>
    public async Task<object> PriceChangesAsync()
    {
        var today = DateTime.UtcNow.Date;
        var start = today.AddDays(-((int)today.DayOfWeek + 6) % 7).AddDays(-49);
        var logs = db.PriceAuditLogs.AsNoTracking().Where(x => x.OrgId == Org && x.NewPriceVnd != null);
        var recent = await logs.OrderByDescending(x => x.Id).Take(7)
            .Select(x => new { x.Id, x.PriceListCode, x.ItemCode, x.Tier, x.OldPriceVnd, x.NewPriceVnd, x.ActorId, x.CreatedAt }).ToListAsync();
        var moves = await logs.Where(x => x.CreatedAt >= start && x.OldPriceVnd != null).Select(x => new { x.CreatedAt, x.OldPriceVnd, x.NewPriceVnd }).ToListAsync();
        var weeks = Enumerable.Range(0, 8).Select(i =>
        {
            var from = start.AddDays(7 * i);
            var inWeek = moves.Where(m => m.CreatedAt >= from && m.CreatedAt < from.AddDays(7)).ToList();
            return new { from, up = inWeek.Count(m => m.NewPriceVnd > m.OldPriceVnd), down = inWeek.Count(m => m.NewPriceVnd < m.OldPriceVnd) };
        }).ToList();
        return new { weeks, recent };
    }

    public async Task<object> DashboardAsync()
    {
        var lists = await db.PriceLists.AsNoTracking().Where(x => x.OrgId == Org).OrderByDescending(x => x.Id).ToListAsync();
        var items = await db.PriceItems.AsNoTracking().Where(x => x.OrgId == Org).ToListAsync();
        var costs = await db.ProductCosts.AsNoTracking().Where(x => x.OrgId == Org && x.IsActive).ToListAsync();
        var competitors = await db.CompetitorPrices.AsNoTracking().Where(x => x.OrgId == Org).ToListAsync();
        var overrides = await db.PriceOverrideRequests.AsNoTracking().Where(x => x.OrgId == Org).ToListAsync();
        var channels = await db.SalesChannelFees.AsNoTracking().Where(x => x.OrgId == Org && x.IsActive).ToListAsync();
        var guardrails = await db.MarginGuardrails.AsNoTracking().Where(x => x.OrgId == Org && x.IsActive).ToListAsync();
        var customerTiersCount = await db.CustomerTiers.AsNoTracking().CountAsync(x => x.OrgId == Org);
        var repricingRulesCount = await db.DynamicPricingRules.AsNoTracking().CountAsync(x => x.OrgId == Org && x.IsActive);
        var outboxPendingCount = await db.PriceSyncOutboxes.AsNoTracking().CountAsync(x => x.OrgId == Org && x.Status != "Acked");
        var taxRulesCount = await db.TaxRules.AsNoTracking().CountAsync(x => x.OrgId == Org);
        var promotionsCount = await db.PromotionCampaigns.AsNoTracking().CountAsync(x => x.OrgId == Org && x.IsActive);

        var activeListIds = lists.Where(l => l.Status == "Active").Select(l => l.Id).ToHashSet();
        var activeItems = items.Where(i => activeListIds.Contains(i.PriceListId)).ToList();

        var tierBreakdown = items
            .Where(i => !string.Equals(i.Tier, "Floor-Guardrail", StringComparison.OrdinalIgnoreCase))
            .GroupBy(i => i.Tier)
            .Select(g => new
            {
                tier = g.Key,
                count = g.Count(),
                avgPrice = Math.Round(g.Average(x => x.Price), 0),
                avgNetMarginPct = g.Any(x => x.NetMarginPct.HasValue)
                    ? Math.Round(g.Where(x => x.NetMarginPct.HasValue).Average(x => x.NetMarginPct!.Value), 1)
                    : (decimal?)null
            })
            .OrderByDescending(x => x.count)
            .ToList();

        var channelSummary = channels.Select(ch =>
        {
            var feePct = ch.PlatformCommissionPct + ch.PaymentFeePct + ch.FreeshipXtraPct + ch.VoucherXtraPct + ch.AffiliateDefaultPct + ch.PlatformTaxWithholdingPct;
            var fixedFee = ch.PiShipFixedVnd + ch.PackagingCostVnd + ch.ExpectedReturnRtoPct / 100m * ch.ReturnLogisticsCostVnd;
            return new
            {
                ch.ChannelCode,
                ch.ChannelName,
                ch.ChannelType,
                totalFeePct = Math.Round(feePct, 2),
                fixedFeeVnd = Math.Round(fixedFee, 0),
                rtoPct = ch.ExpectedReturnRtoPct
            };
        }).ToList();

        var listDtos = lists.Select(l =>
        {
            var li = items.Where(i => i.PriceListId == l.Id).ToList();
            return new
            {
                l.Code,
                l.Name,
                l.ListType,
                l.ChannelCode,
                l.CustomerTierCode,
                l.EffectiveFrom,
                l.EffectiveTo,
                l.Status,
                items = li.Count,
                floorBreaches = li.Count(i => i.GuardrailStatus is "FloorBreach" or "CriticalLoss")
            };
        }).ToList();

        var allMargins = activeItems.Where(i => i.NetMarginPct.HasValue).Select(i => i.NetMarginPct!.Value).ToList();

        return new
        {
            totalLists = lists.Count,
            activeLists = lists.Count(l => l.Status == "Active"),
            draftLists = lists.Count(l => l.Status == "Draft"),
            simulatedLists = lists.Count(l => l.Status == "MarginSimulated"),
            pendingApprovalLists = lists.Count(l => l.Status == "PendingApproval"),
            scheduledLists = lists.Count(l => l.Status == "Scheduled"),
            expiredLists = lists.Count(l => l.Status is "Expired" or "Archived"),
            suspendedLists = lists.Count(l => l.Status == "Suspended"),
            totalItems = items.Count,
            pricedSkus = activeItems.Select(i => i.ItemCode).Distinct().Count(),
            distinctSkus = Math.Max(costs.Count, items.Select(i => i.ItemCode).Distinct().Count()),
            avgNetMarginPct = allMargins.Count > 0 ? Math.Round(allMargins.Average(), 1) : 0m,
            healthyCount = activeItems.Count(i => i.GuardrailStatus == "Pass"),
            warningCount = activeItems.Count(i => i.GuardrailStatus == "Warning"),
            floorBreachCount = activeItems.Count(i => i.GuardrailStatus is "FloorBreach" or "CriticalLoss"),
            openPriceWarAlerts = competitors.Count(c => c.AlertStatus is "PriceWarAlert" or "CompetitorDumping"),
            circuitBreakerCount = competitors.Count(c => c.CircuitBreakerTriggered),
            pendingOverridesCount = overrides.Count(o => o.Status is "PendingL1" or "PendingL2"),
            guardrailRulesCount = guardrails.Count,
            channelFeesCount = channels.Count,
            customerTiersCount,
            repricingRulesCount,
            outboxPendingCount,
            taxRulesCount,
            promotionsCount,
            tierBreakdown,
            channelSummary,
            lists = listDtos
        };
    }

    private async Task<PriceList?> Get(string code)
    {
        code = code.Trim().ToUpperInvariant();
        return await db.PriceLists.FirstOrDefaultAsync(x => x.OrgId == Org && x.Code == code);
    }

    public async Task<object?> SetPriceAsync(string code, SetPriceDto dto, string actor = "system")
    {
        var l = await Get(code);
        if (l is null) return null;
        if (l.Status != "Draft")
            throw new InvalidOperationException($"Bảng giá {l.Code} đang ở trạng thái {l.Status} — không thể sửa giá trực tiếp. Chỉ sửa được khi ở Draft.");
        if (dto.Price <= 0)
            throw new InvalidOperationException("Đơn giá phải lớn hơn 0 VND.");

        var item = dto.ItemCode.Trim().ToUpperInvariant();
        var tier = string.IsNullOrWhiteSpace(dto.Tier) ? "Default" : dto.Tier!.Trim();
        var minQty = dto.MinQty > 0 ? dto.MinQty : InferMinQtyFromTier(tier);

        var pc = await db.ProductCosts.FirstOrDefaultAsync(x => x.OrgId == Org && x.ItemCode == item);
        var uom = string.IsNullOrWhiteSpace(dto.UomCode) ? (pc?.BaseUom ?? "CAI") : dto.UomCode!.Trim().ToUpperInvariant();

        // Anti-Fat-Finger Check against current active price
        if (!dto.ConfirmExtremeVariance)
        {
            var currentActive = await ResolveActiveUnitPriceAsync(item, tier);
            if (currentActive.HasValue && currentActive.Value > 0)
            {
                if (dto.Price < currentActive.Value * 0.65m)
                    throw new InvalidOperationException($"Cảnh báo Anti-Fat-Finger: Giá mới ({dto.Price:N0}đ) giảm >35% so với giá đang hiệu lực ({currentActive.Value:N0}đ). Vui lòng xác nhận biến động lớn.");
                if (dto.Price > currentActive.Value * 2.0m)
                    throw new InvalidOperationException($"Cảnh báo Anti-Fat-Finger: Giá mới ({dto.Price:N0}đ) tăng >100% so với giá đang hiệu lực ({currentActive.Value:N0}đ). Vui lòng xác nhận biến động lớn.");
            }
        }

        var pi = await db.PriceItems.FirstOrDefaultAsync(x =>
            x.OrgId == Org && x.PriceListId == l.Id && x.ItemCode == item && x.Tier == tier && x.UomCode == uom && x.MinQty == minQty);

        decimal? oldPrice = pi?.Price;
        if (pi is null)
        {
            pi = new PriceItem
            {
                OrgId = Org,
                PriceListId = l.Id,
                ItemCode = item,
                Tier = tier,
                UomCode = uom,
                MinQty = minQty,
                MaxQty = dto.MaxQty,
                PricingStrategy = string.IsNullOrWhiteSpace(dto.PricingStrategy) ? "Fixed" : dto.PricingStrategy!.Trim(),
                ListPrice = dto.Price,
                DiscountPct = dto.DiscountPct,
                Price = dto.Price
            };
            db.PriceItems.Add(pi);
        }
        else
        {
            pi.Price = dto.Price;
            pi.MaxQty = dto.MaxQty;
            pi.DiscountPct = dto.DiscountPct;
            if (!string.IsNullOrWhiteSpace(dto.PricingStrategy)) pi.PricingStrategy = dto.PricingStrategy!.Trim();
        }

        await EvaluateItemMarginAsync(l, pi, pc);
        await db.SaveChangesAsync();

        await WriteAuditAsync(
            "PriceItem", item, l.Code,
            oldPrice.HasValue ? "UPDATE_PRICE" : "ADD_PRICE",
            item, l.ChannelCode, tier, oldPrice, pi.Price, actor,
            $"Set price for {item} ({tier}, MOQ {minQty})");

        return new
        {
            list = l.Code,
            pi.ItemCode,
            pi.Tier,
            pi.UomCode,
            pi.MinQty,
            pi.MaxQty,
            pi.Price,
            pi.NetMarginPct,
            pi.FloorPriceVnd,
            pi.GuardrailStatus
        };
    }

    public async Task<bool> DeleteItemAsync(string code, string itemCode, string tier, string? uomCode = null, int? minQty = null, string actor = "system")
    {
        var l = await Get(code);
        if (l is null) return false;
        if (l.Status != "Draft")
            throw new InvalidOperationException($"Bảng giá {l.Code} đang ở trạng thái {l.Status}, chỉ xóa dòng giá khi ở Draft.");

        var ic = itemCode.Trim().ToUpperInvariant();
        var tr = string.IsNullOrWhiteSpace(tier) ? "Default" : tier.Trim();
        var query = db.PriceItems.Where(x => x.OrgId == Org && x.PriceListId == l.Id && x.ItemCode == ic && x.Tier == tr);
        if (!string.IsNullOrWhiteSpace(uomCode))
            query = query.Where(x => x.UomCode == uomCode.Trim().ToUpperInvariant());
        if (minQty.HasValue)
            query = query.Where(x => x.MinQty == minQty.Value);

        var pi = await query.FirstOrDefaultAsync();
        if (pi is null) return false;

        var oldPrice = pi.Price;
        db.PriceItems.Remove(pi);
        await db.SaveChangesAsync();
        await WriteAuditAsync("PriceItem", ic, l.Code, "DELETE_PRICE", ic, l.ChannelCode, tr, oldPrice, null, actor, "Deleted line item from draft");
        return true;
    }

    public async Task<object?> SimulatePriceListAsync(string code, string actor = "system")
    {
        var l = await Get(code);
        if (l is null) return null;
        if (l.Status is not ("Draft" or "MarginSimulated" or "Rejected"))
            throw new InvalidOperationException($"Chỉ có thể mô phỏng bảng giá ở trạng thái Draft/Rejected (hiện tại: {l.Status}).");

        var sim = await RunSimulationInternalAsync(l);
        l.Status = "MarginSimulated";
        l.SimulationSummaryJson = JsonSerializer.Serialize(sim);
        await db.SaveChangesAsync();
        await WriteAuditAsync("PriceList", l.Code, l.Code, "SIMULATE_MARGIN", null, l.ChannelCode, l.CustomerTierCode, null, null, actor,
            $"Margin simulation: {sim.PassCount} pass, {sim.WarningCount} warning, {sim.FloorBreachCount} floor breach");

        return new { l.Code, l.Status, simulation = sim };
    }

    public async Task<object?> SubmitForApprovalAsync(string code, string actor = "system")
    {
        var l = await Get(code);
        if (l is null) return null;
        if (l.Status is not ("Draft" or "MarginSimulated" or "Rejected"))
            throw new InvalidOperationException($"Bảng giá {l.Code} đang ở trạng thái {l.Status}, không thể trình duyệt.");

        var sim = await RunSimulationInternalAsync(l);
        l.SimulationSummaryJson = JsonSerializer.Serialize(sim);
        l.Status = "PendingApproval";
        l.SubmittedBy = actor;
        l.SubmittedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();

        await WriteAuditAsync("PriceList", l.Code, l.Code, "SUBMIT_APPROVAL", null, l.ChannelCode, l.CustomerTierCode, null, null, actor,
            $"Submitted for approval (Floor breaches: {sim.FloorBreachCount})");

        return new { l.Code, l.Status, l.SubmittedBy, l.SubmittedAt, simulation = sim };
    }

    public async Task<object?> ApprovePriceListAsync(string code, string actor, IEnumerable<string> roles, bool activateNow = true, string? note = null)
    {
        var l = await Get(code);
        if (l is null) return null;
        if (l.Status is not ("PendingApproval" or "MarginSimulated"))
            throw new InvalidOperationException($"Bảng giá {l.Code} đang ở trạng thái {l.Status}, cần PendingApproval hoặc MarginSimulated để duyệt.");

        var roleList = roles.ToList();
        var isPrivileged = roleList.Any(r => r.Equals("Admin", StringComparison.OrdinalIgnoreCase)
            || r.Equals("PricingAdmin", StringComparison.OrdinalIgnoreCase)
            || r.Equals("FinanceDirector", StringComparison.OrdinalIgnoreCase)
            || r.Equals("CFO", StringComparison.OrdinalIgnoreCase));

        var maker = l.SubmittedBy ?? l.CreatedBy;
        if (!isPrivileged && string.Equals(maker, actor, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("Vi phạm nguyên tắc Maker ≠ Checker: Người tạo/trình bảng giá không được tự phê duyệt.");

        var sim = await RunSimulationInternalAsync(l);
        if (sim.BlockedByFloor)
        {
            throw new GuardrailBlockedException(
                $"BỊ CHẶN KÍCH HOẠT: Có {sim.FloorBreachCount} SKU vi phạm Margin Floor Guardrail ({string.Join(", ", sim.BreachSkus)}). Vui lòng điều chỉnh giá trên Giá sàn trước khi duyệt/kích hoạt.",
                sim);
        }

        l.ApprovedBy = actor;
        l.ApprovedAt = DateTime.UtcNow;
        if (!string.IsNullOrWhiteSpace(note)) l.Notes = note.Trim();

        if (!activateNow && l.EffectiveFrom.Date > DateTime.Today)
        {
            l.Status = "Scheduled";
            await db.SaveChangesAsync();
            await WriteAuditAsync("PriceList", l.Code, l.Code, "APPROVE_SCHEDULED", null, l.ChannelCode, l.CustomerTierCode, null, null, actor, note ?? "Approved and scheduled for future effective date");
            return new { l.Code, l.Status, l.ApprovedBy, l.ApprovedAt, expiredOverlaps = 0, simulation = sim };
        }

        return await ActivateListTransactionAsync(l, actor, sim, note);
    }

    public async Task<object?> RejectPriceListAsync(string code, string actor, string reason)
    {
        var l = await Get(code);
        if (l is null) return null;
        if (l.Status is not ("PendingApproval" or "MarginSimulated"))
            throw new InvalidOperationException($"Chỉ có thể từ chối bảng giá ở PendingApproval/MarginSimulated (hiện tại: {l.Status}).");

        l.Status = "Draft";
        l.Notes = string.IsNullOrWhiteSpace(reason) ? "Trả về chỉnh sửa" : $"[Từ chối bởi {actor}]: {reason.Trim()}";
        await db.SaveChangesAsync();
        await WriteAuditAsync("PriceList", l.Code, l.Code, "REJECT_LIST", null, l.ChannelCode, l.CustomerTierCode, null, null, actor, l.Notes);
        return new { l.Code, l.Status, l.Notes };
    }

    public async Task<object?> ActivateAsync(string code, string actor = "system")
    {
        var l = await Get(code);
        if (l is null) return null;

        var sim = await RunSimulationInternalAsync(l);
        if (sim.BlockedByFloor)
        {
            throw new GuardrailBlockedException(
                $"BỊ CHẶN KÍCH HOẠT: Có {sim.FloorBreachCount} SKU có biên lợi nhuận ròng thấp hơn Margin Floor Guard ({string.Join(", ", sim.BreachSkus)}).",
                sim);
        }

        return await ActivateListTransactionAsync(l, actor, sim, "Direct activation passed Margin Floor Guard");
    }

    private async Task<object> ActivateListTransactionAsync(PriceList l, string actor, SimulationResult sim, string? note)
    {
        using var tx = await db.Database.BeginTransactionAsync();
        l.Status = "Active";
        l.ApprovedBy ??= actor;
        l.ApprovedAt ??= DateTime.UtcNow;
        l.SimulationSummaryJson = JsonSerializer.Serialize(sim);

        // Scope-aware expiration: only expire Active lists matching the SAME (ChannelCode, CustomerTierCode, ListType)
        var targetChannel = (l.ChannelCode ?? "").ToUpperInvariant();
        var targetTier = (l.CustomerTierCode ?? "").ToUpperInvariant();
        var targetType = (l.ListType ?? "Base").ToUpperInvariant();

        var candidates = await db.PriceLists
            .Where(x => x.OrgId == Org && x.Status == "Active" && x.Id != l.Id)
            .ToListAsync();

        var expiredCount = 0;
        foreach (var o in candidates)
        {
            var sameScope = string.Equals((o.ChannelCode ?? "").ToUpperInvariant(), targetChannel, StringComparison.Ordinal)
                         && string.Equals((o.CustomerTierCode ?? "").ToUpperInvariant(), targetTier, StringComparison.Ordinal)
                         && string.Equals((o.ListType ?? "Base").ToUpperInvariant(), targetType, StringComparison.Ordinal);

            if (!sameScope) continue;

            if (o.EffectiveFrom.Date <= (l.EffectiveTo?.Date ?? DateTime.MaxValue.Date)
                && (o.EffectiveTo?.Date ?? DateTime.MaxValue.Date) >= l.EffectiveFrom.Date
                && o.Priority <= l.Priority)
            {
                o.Status = "Expired";
                expiredCount++;
            }
        }

        await db.SaveChangesAsync();
        await tx.CommitAsync();

        await WriteAuditAsync("PriceList", l.Code, l.Code, "ACTIVATE_LIST", null, l.ChannelCode, l.CustomerTierCode, null, null, actor,
            note ?? $"Activated scope={targetChannel}/{targetType}, expired {expiredCount} overlapping list(s)");

        return new { l.Code, l.Status, expiredOverlaps = expiredCount, l.ApprovedBy, l.ApprovedAt, simulation = sim };
    }

    public async Task<object?> SuspendPriceListAsync(string code, string actor, string reason, bool rollbackPrevious = true)
    {
        var l = await Get(code);
        if (l is null) return null;
        if (l.Status != "Active")
            throw new InvalidOperationException($"Chỉ có thể đóng băng khẩn cấp bảng giá đang Active (hiện tại: {l.Status}).");

        l.Status = "Suspended";
        l.Notes = $"[SUSPENDED by {actor}]: {reason}";

        string? rolledBackCode = null;
        if (rollbackPrevious)
        {
            var targetChannel = (l.ChannelCode ?? "").ToUpperInvariant();
            var prev = await db.PriceLists
                .Where(x => x.OrgId == Org && x.Status == "Expired" && x.Id != l.Id)
                .OrderByDescending(x => x.EffectiveFrom)
                .ToListAsync();
            var match = prev.FirstOrDefault(x => string.Equals((x.ChannelCode ?? "").ToUpperInvariant(), targetChannel, StringComparison.Ordinal));
            if (match != null)
            {
                match.Status = "Active";
                rolledBackCode = match.Code;
            }
        }

        await db.SaveChangesAsync();
        await WriteAuditAsync("PriceList", l.Code, l.Code, "SUSPEND_ROLLBACK", null, l.ChannelCode, l.CustomerTierCode, null, null, actor,
            $"Suspended ({reason}); rollback={rolledBackCode ?? "none"}");

        return new { l.Code, l.Status, rolledBackCode };
    }

    public async Task<object?> ArchivePriceListAsync(string code, string actor = "system")
    {
        var l = await Get(code);
        if (l is null) return null;
        if (l.Status == "Active")
            throw new InvalidOperationException("Không thể lưu trữ bảng giá đang Active. Hãy Suspend hoặc thay thế trước.");
        l.Status = "Archived";
        await db.SaveChangesAsync();
        await WriteAuditAsync("PriceList", l.Code, l.Code, "ARCHIVE_LIST", null, l.ChannelCode, l.CustomerTierCode, null, null, actor, "Archived price list");
        return new { l.Code, l.Status };
    }

    public async Task<object?> CloneToDraftAsync(string sourceCode, CloneListDto dto, string actor = "system")
    {
        var src = await Get(sourceCode);
        if (src is null) return null;
        var newCode = (dto.NewCode ?? "").Trim().ToUpperInvariant();
        if (newCode.Length == 0) throw new InvalidOperationException("Cần mã bảng giá mới.");
        if (dto.EffectiveTo.HasValue && dto.EffectiveTo.Value.Date < dto.EffectiveFrom.Date)
            throw new InvalidOperationException("Ngày kết thúc hiệu lực phải >= ngày bắt đầu.");
        if (await db.PriceLists.AnyAsync(x => x.OrgId == Org && x.Code == newCode))
            throw new InvalidOperationException($"Bảng giá {newCode} đã tồn tại.");

        using var tx = await db.Database.BeginTransactionAsync();
        var clone = new PriceList
        {
            OrgId = Org,
            Code = newCode,
            Name = string.IsNullOrWhiteSpace(dto.NewName) ? $"{src.Name} (Bản sao)" : dto.NewName!.Trim(),
            ListType = src.ListType,
            ChannelCode = src.ChannelCode,
            CustomerTierCode = src.CustomerTierCode,
            RegionCode = src.RegionCode,
            Currency = src.Currency,
            TaxIncluded = src.TaxIncluded,
            Priority = src.Priority,
            VersionNo = src.VersionNo + 1,
            ParentPriceListCode = src.Code,
            EffectiveFrom = dto.EffectiveFrom,
            EffectiveTo = dto.EffectiveTo,
            Status = "Draft",
            CreatedBy = actor
        };
        db.PriceLists.Add(clone);
        await db.SaveChangesAsync();

        var srcItems = await db.PriceItems.AsNoTracking().Where(x => x.OrgId == Org && x.PriceListId == src.Id).ToListAsync();
        foreach (var it in srcItems)
        {
            db.PriceItems.Add(new PriceItem
            {
                OrgId = Org,
                PriceListId = clone.Id,
                ItemCode = it.ItemCode,
                Tier = it.Tier,
                Price = it.Price,
                UomCode = it.UomCode,
                MinQty = it.MinQty,
                MaxQty = it.MaxQty,
                PricingStrategy = it.PricingStrategy,
                ListPrice = it.ListPrice,
                DiscountPct = it.DiscountPct,
                LandedCostSnapshot = it.LandedCostSnapshot,
                ChannelBreakEvenVnd = it.ChannelBreakEvenVnd,
                NetMarginPct = it.NetMarginPct,
                FloorPriceVnd = it.FloorPriceVnd,
                GuardrailStatus = it.GuardrailStatus
            });
        }
        await db.SaveChangesAsync();
        await tx.CommitAsync();

        await WriteAuditAsync("PriceList", clone.Code, clone.Code, "CLONE_LIST", null, clone.ChannelCode, clone.CustomerTierCode, null, null, actor, $"Cloned from {src.Code} ({srcItems.Count} items)");
        return new { clone.Code, clone.Name, clone.EffectiveFrom, clone.EffectiveTo, clone.Status, items = srcItems.Count };
    }

    public async Task<object?> ItemsAsync(string code)
    {
        var l = await Get(code);
        if (l is null) return null;
        var items = await db.PriceItems.AsNoTracking().Where(x => x.OrgId == Org && x.PriceListId == l.Id)
            .OrderBy(x => x.ItemCode).ThenBy(x => x.MinQty).ThenBy(x => x.Tier)
            .ToListAsync();
        var skuMap = (await db.ProductCosts.AsNoTracking().Where(c => c.OrgId == Org).ToListAsync())
            .ToDictionary(c => c.ItemCode, StringComparer.OrdinalIgnoreCase);

        var rows = items.Select(x =>
        {
            skuMap.TryGetValue(x.ItemCode, out var pc);
            return new
            {
                x.ItemCode,
                skuName = pc?.SkuName ?? x.ItemCode,
                categoryCode = pc?.CategoryCode ?? "GENERAL",
                x.Tier,
                x.UomCode,
                x.MinQty,
                x.MaxQty,
                x.PricingStrategy,
                x.ListPrice,
                x.DiscountPct,
                x.Price,
                x.LandedCostSnapshot,
                x.ChannelBreakEvenVnd,
                x.NetMarginPct,
                x.FloorPriceVnd,
                x.GuardrailStatus
            };
        }).ToList();

        return new
        {
            list = l.Code,
            l.Name,
            l.ListType,
            l.ChannelCode,
            l.CustomerTierCode,
            l.RegionCode,
            l.TaxIncluded,
            l.Priority,
            l.EffectiveFrom,
            l.EffectiveTo,
            l.Status,
            l.CreatedBy,
            l.SubmittedBy,
            l.ApprovedBy,
            l.ApprovedAt,
            l.Notes,
            count = rows.Count,
            items = rows
        };
    }

    public async Task<object> ResolvePriceAsync(string item, string? tier, string? date, int qty = 1, string? channel = null)
    {
        if (string.IsNullOrWhiteSpace(item))
            return new { found = false, item = "", tier = tier ?? "Default", date = DateTime.Now.ToString("yyyy-MM-dd") };

        item = item.Trim().ToUpperInvariant();
        var requestedTier = string.IsNullOrWhiteSpace(tier) ? "Default" : tier!.Trim();
        // Never allow Floor-Guardrail internal string to be resolved externally as a sale price
        if (string.Equals(requestedTier, "Floor-Guardrail", StringComparison.OrdinalIgnoreCase))
            requestedTier = "Default";

        var at = DateTime.TryParse(date, out var d) ? d.Date : DateTime.Now.Date;
        qty = Math.Max(1, qty);

        var allActive = await db.PriceLists.AsNoTracking()
            .Where(x => x.OrgId == Org && x.Status == "Active")
            .OrderByDescending(x => x.Priority)
            .ThenByDescending(x => x.EffectiveFrom)
            .ToListAsync();

        var lists = allActive
            .Where(x => x.EffectiveFrom.Date <= at && (x.EffectiveTo == null || x.EffectiveTo.Value.Date >= at))
            .OrderByDescending(x => !string.IsNullOrWhiteSpace(channel) && string.Equals(x.ChannelCode, channel, StringComparison.OrdinalIgnoreCase))
            .ThenByDescending(x => x.Priority)
            .ToList();

        var customerTier = await db.CustomerTiers.FirstOrDefaultAsync(t => t.OrgId == Org && t.TierCode == requestedTier);
        var fallbackTier = customerTier?.FallbackTierCode ?? "Default";

        foreach (var l in lists)
        {
            var listItems = await db.PriceItems.AsNoTracking()
                .Where(x => x.OrgId == Org && x.PriceListId == l.Id && x.ItemCode == item
                    && x.Tier != "Floor-Guardrail")
                .ToListAsync();

            if (listItems.Count == 0) continue;

            // 1. Check MOQ-matched item for requested tier (or B2B MOQ auto-selection when qty >= 20)
            var matched = listItems
                .Where(x => string.Equals(x.Tier, requestedTier, StringComparison.OrdinalIgnoreCase)
                            && x.MinQty <= qty && (x.MaxQty == null || x.MaxQty >= qty))
                .OrderByDescending(x => x.MinQty)
                .FirstOrDefault();

            if (matched == null && (requestedTier.StartsWith("B2B", StringComparison.OrdinalIgnoreCase) || string.Equals(channel, "B2B", StringComparison.OrdinalIgnoreCase)))
            {
                matched = listItems
                    .Where(x => x.Tier.StartsWith("B2B", StringComparison.OrdinalIgnoreCase)
                                && x.MinQty <= qty && (x.MaxQty == null || x.MaxQty >= qty))
                    .OrderByDescending(x => x.MinQty)
                    .FirstOrDefault();
            }

            matched ??= listItems.FirstOrDefault(x => string.Equals(x.Tier, requestedTier, StringComparison.OrdinalIgnoreCase))
                     ?? listItems.FirstOrDefault(x => string.Equals(x.Tier, fallbackTier, StringComparison.OrdinalIgnoreCase))
                     ?? listItems.FirstOrDefault(x => string.Equals(x.Tier, "Default", StringComparison.OrdinalIgnoreCase));

            if (matched != null)
            {
                var pc = await db.ProductCosts.FirstOrDefaultAsync(x => x.OrgId == Org && x.ItemCode == item);
                var vatPct = pc?.VatRatePct ?? 10m;
                var preTax = l.TaxIncluded ? Math.Round(matched.Price / (1m + vatPct / 100m), 0) : matched.Price;
                var postTax = l.TaxIncluded ? matched.Price : Math.Round(matched.Price * (1m + vatPct / 100m), 0);

                return new
                {
                    found = true,
                    item,
                    skuName = pc?.SkuName ?? item,
                    requestedTier,
                    tier = matched.Tier,
                    qty,
                    uomCode = matched.UomCode,
                    fallbackToDefault = !string.Equals(matched.Tier, requestedTier, StringComparison.OrdinalIgnoreCase),
                    price = matched.Price,
                    preTaxUnitPrice = preTax,
                    vatRatePct = vatPct,
                    vatAmount = postTax - preTax,
                    postTaxUnitPrice = postTax,
                    lineTotalVnd = postTax * qty,
                    priceList = l.Code,
                    priceListName = l.Name,
                    date = at.ToString("yyyy-MM-dd")
                };
            }
        }

        return new { found = false, item, requestedTier, tier = requestedTier, qty, date = at.ToString("yyyy-MM-dd") };
    }

    public async Task<object> SimulateDynamicPriceAsync(SimulatorRequestDto req)
    {
        var itemCode = (req.ItemCode ?? "").Trim().ToUpperInvariant();
        if (string.IsNullOrWhiteSpace(itemCode))
            throw new InvalidOperationException("Cần chọn mã SKU.");

        var qty = Math.Max(1, req.Qty);
        var channelCode = string.IsNullOrWhiteSpace(req.ChannelCode) ? "SHOWROOM" : req.ChannelCode!.Trim().ToUpperInvariant();
        var tierCode = string.IsNullOrWhiteSpace(req.CustomerTierCode) ? "Default" : req.CustomerTierCode!.Trim();

        var pc = await db.ProductCosts.FirstOrDefaultAsync(x => x.OrgId == Org && x.ItemCode == itemCode);
        var ch = await db.SalesChannelFees.FirstOrDefaultAsync(x => x.OrgId == Org && x.ChannelCode == channelCode)
              ?? await db.SalesChannelFees.FirstOrDefaultAsync(x => x.OrgId == Org && x.ChannelCode == "SHOWROOM");
        var tierObj = await db.CustomerTiers.FirstOrDefaultAsync(x => x.OrgId == Org && x.TierCode == tierCode);
        var bracket = (await db.VolumeBrackets.AsNoTracking().Where(x => x.OrgId == Org && x.IsActive).ToListAsync())
            .Where(b => b.MinQty <= qty && (b.MaxQty == null || b.MaxQty >= qty)
                        && (string.IsNullOrEmpty(b.ChannelCode) || string.Equals(b.ChannelCode, channelCode, StringComparison.OrdinalIgnoreCase)))
            .OrderByDescending(b => b.MinQty)
            .FirstOrDefault();

        // Resolve base price from Active price list
        var resolvedDefault = await db.PriceItems.AsNoTracking()
            .Join(db.PriceLists.Where(l => l.OrgId == Org && l.Status == "Active"),
                  pi => pi.PriceListId, pl => pl.Id, (pi, pl) => new { pi, pl })
            .Where(x => x.pi.OrgId == Org && x.pi.ItemCode == itemCode)
            .OrderByDescending(x => x.pl.EffectiveFrom)
            .ToListAsync();

        var channelSpecificTier = channelCode switch
        {
            "TIKTOK" => "Retail-TikTok",
            "SHOPEE" => "Retail-Shopee",
            "DEALER" => "Dealer",
            _ => tierCode
        };

        var directMatch = resolvedDefault.FirstOrDefault(x =>
            string.Equals(x.pi.Tier, tierCode, StringComparison.OrdinalIgnoreCase)
            && x.pi.MinQty <= qty && (x.pi.MaxQty == null || x.pi.MaxQty >= qty));

        var baseDefaultPrice = resolvedDefault.FirstOrDefault(x => string.Equals(x.pi.Tier, "Default", StringComparison.OrdinalIgnoreCase))?.pi.Price
                            ?? resolvedDefault.FirstOrDefault()?.pi.Price
                            ?? ((pc?.LandedCostVnd ?? 500_000m) * 1.45m);

        var tierMatchPrice = directMatch?.pi.Price
                          ?? resolvedDefault.FirstOrDefault(x => string.Equals(x.pi.Tier, channelSpecificTier, StringComparison.OrdinalIgnoreCase))?.pi.Price;

        var baseListPrice = baseDefaultPrice;
        decimal unitBeforePromo;
        decimal tierDiscountPct;

        if (req.CustomUnitPriceVnd.HasValue && req.CustomUnitPriceVnd.Value > 0)
        {
            unitBeforePromo = req.CustomUnitPriceVnd.Value;
            tierDiscountPct = baseListPrice > 0 ? Math.Round((baseListPrice - unitBeforePromo) / baseListPrice * 100m, 2) : 0m;
        }
        else if (tierMatchPrice.HasValue && tierMatchPrice.Value > 0)
        {
            unitBeforePromo = tierMatchPrice.Value;
            tierDiscountPct = baseListPrice > 0 ? Math.Round((baseListPrice - unitBeforePromo) / baseListPrice * 100m, 2) : 0m;
        }
        else
        {
            tierDiscountPct = Math.Max(tierObj?.DefaultDiscountPct ?? 0m, bracket?.ExtraDiscountPct ?? 0m);
            unitBeforePromo = Math.Round(baseListPrice * (1m - tierDiscountPct / 100m), 0);
        }

        var tierDiscountVnd = Math.Max(0m, baseListPrice - unitBeforePromo);
        var promoDiscountVnd = Math.Round(unitBeforePromo * Math.Max(0m, req.PromoPct) / 100m, 0) + Math.Max(0m, req.PromoFixedVnd);
        var finalCustomerPrice = Math.Max(1m, unitBeforePromo - promoDiscountVnd);

        var vatRate = pc?.VatRatePct ?? 10m;
        var netRevenueExVat = Math.Round(finalCustomerPrice / (1m + vatRate / 100m), 0);
        var vatAmount = finalCustomerPrice - netRevenueExVat;
        var landedCost = req.CustomLandedCostVnd.HasValue && req.CustomLandedCostVnd.Value >= 0
            ? req.CustomLandedCostVnd.Value
            : (pc?.LandedCostVnd ?? Math.Round(finalCustomerPrice * 0.65m, 0));

        // Channel Fee Waterfall
        var commissionVnd = Math.Round(finalCustomerPrice * (ch?.PlatformCommissionPct ?? 0m) / 100m, 0);
        var paymentFeeVnd = Math.Round(finalCustomerPrice * (ch?.PaymentFeePct ?? 0m) / 100m, 0);
        var freeshipVnd = Math.Round(finalCustomerPrice * (ch?.FreeshipXtraPct ?? 0m) / 100m, 0);
        var voucherXtraVnd = Math.Round(finalCustomerPrice * (ch?.VoucherXtraPct ?? 0m) / 100m, 0);
        var affiliateVnd = Math.Round(finalCustomerPrice * (ch?.AffiliateDefaultPct ?? 0m) / 100m, 0);
        var taxWithholdVnd = Math.Round(finalCustomerPrice * (ch?.PlatformTaxWithholdingPct ?? 0m) / 100m, 0);
        var piShipVnd = ch?.PiShipFixedVnd ?? 0m;
        var packagingVnd = ch?.PackagingCostVnd ?? 0m;
        var expectedRtoVnd = Math.Round((ch?.ExpectedReturnRtoPct ?? 0m) / 100m * ((ch?.ReturnLogisticsCostVnd ?? 0m) + packagingVnd), 0);

        var totalChannelFeeVnd = commissionVnd + paymentFeeVnd + freeshipVnd + voucherXtraVnd + affiliateVnd + taxWithholdVnd + piShipVnd + packagingVnd + expectedRtoVnd;
        var netContributionVnd = netRevenueExVat - landedCost - totalChannelFeeVnd;
        var grossMarginPct = netRevenueExVat > 0 ? Math.Round((netRevenueExVat - landedCost) / netRevenueExVat * 100m, 2) : 0m;
        var netMarginPct = netRevenueExVat > 0 ? Math.Round(netContributionVnd / netRevenueExVat * 100m, 2) : 0m;

        var guardrail = await ResolveGuardrailAsync(pc?.CategoryCode, channelCode, itemCode);
        var minFloorMarginPct = guardrail?.MinFloorMarginPct ?? 6m;
        var warningMarginPct = guardrail?.WarningMarginPct ?? 12m;
        var targetMarginPct = guardrail?.TargetMarginPct ?? 18m;

        var variableFeePct = ((ch?.PlatformCommissionPct ?? 0m) + (ch?.PaymentFeePct ?? 0m) + (ch?.FreeshipXtraPct ?? 0m)
            + (ch?.VoucherXtraPct ?? 0m) + (ch?.AffiliateDefaultPct ?? 0m) + (ch?.PlatformTaxWithholdingPct ?? 0m)) / 100m;
        var fixedCostSum = landedCost + piShipVnd + packagingVnd + expectedRtoVnd;
        var breakEvenDenom = Math.Max(0.1m, 1m / (1m + vatRate / 100m) - variableFeePct);
        var breakEvenPriceVnd = Math.Round(fixedCostSum / breakEvenDenom, 0);
        var floorDenom = Math.Max(0.1m, (1m - minFloorMarginPct / 100m) / (1m + vatRate / 100m) - variableFeePct);
        var floorPriceVnd = Math.Round(fixedCostSum / floorDenom, 0);

        var verdict = netMarginPct < 0m ? "BLOCK"
            : netMarginPct < minFloorMarginPct ? "BLOCK"
            : netMarginPct < warningMarginPct ? "WARNING"
            : "PASS";

        var verdictReason = verdict == "BLOCK"
            ? $"BỊ CHẶN: Biên ròng ({netMarginPct:0.0}%) thấp hơn Ngưỡng sàn ({minFloorMarginPct:0.0}%). Giá tối thiểu phải >= {floorPriceVnd:N0} đ."
            : verdict == "WARNING"
                ? $"CẢNH BÁO: Biên ròng ({netMarginPct:0.0}%) đạt sàn nhưng dưới mục tiêu ({targetMarginPct:0.0}%). Cần L1 xem xét."
                : $"ĐẠT CHUẨN: Biên ròng ({netMarginPct:0.0}%) vượt mục tiêu ({targetMarginPct:0.0}%).";

        return new
        {
            itemCode,
            skuName = pc?.SkuName ?? itemCode,
            categoryCode = pc?.CategoryCode ?? "GENERAL",
            channelCode,
            channelName = ch?.ChannelName ?? channelCode,
            customerTierCode = tierCode,
            qty,
            volumeBracketLabel = bracket?.BracketName ?? $"SL {qty}",
            baseListPriceVnd = baseListPrice,
            tierDiscountPct,
            tierDiscountVnd,
            promoDiscountVnd,
            finalCustomerPriceVnd = finalCustomerPrice,
            orderTotalVnd = finalCustomerPrice * qty,
            vatRatePct = vatRate,
            netRevenueExVatVnd = netRevenueExVat,
            vatAmountVnd = vatAmount,
            landedCostVnd = landedCost,
            channelFees = new
            {
                commissionVnd,
                paymentFeeVnd,
                freeshipVnd,
                voucherXtraVnd,
                affiliateVnd,
                taxWithholdVnd,
                piShipVnd,
                packagingVnd,
                expectedRtoVnd,
                totalChannelFeeVnd
            },
            breakEvenPriceVnd,
            floorPriceVnd,
            netContributionVnd,
            orderNetProfitVnd = netContributionVnd * qty,
            grossMarginPct,
            netMarginPct,
            guardrail = new
            {
                ruleCode = guardrail?.RuleCode ?? "DEFAULT",
                minFloorMarginPct,
                warningMarginPct,
                targetMarginPct,
                verdict,
                reason = verdictReason
            }
        };
    }

    private sealed record SimulationResult(
        int TotalItems,
        int PassCount,
        int WarningCount,
        int FloorBreachCount,
        decimal AvgNetMarginPct,
        bool BlockedByFloor,
        List<string> BreachSkus);

    private async Task<SimulationResult> RunSimulationInternalAsync(PriceList l)
    {
        var items = await db.PriceItems
            .Where(x => x.OrgId == Org && x.PriceListId == l.Id && x.Tier != "Floor-Guardrail")
            .ToListAsync();
        var costs = (await db.ProductCosts.AsNoTracking().Where(x => x.OrgId == Org).ToListAsync())
            .ToDictionary(c => c.ItemCode, StringComparer.OrdinalIgnoreCase);

        var pass = 0;
        var warn = 0;
        var breach = 0;
        var breachSkus = new List<string>();
        var margins = new List<decimal>();

        foreach (var pi in items)
        {
            costs.TryGetValue(pi.ItemCode, out var pc);
            var gr = await EvaluateItemMarginAsync(l, pi, pc);
            if (pi.NetMarginPct.HasValue) margins.Add(pi.NetMarginPct.Value);

            if (pi.GuardrailStatus is "FloorBreach" or "CriticalLoss")
            {
                if (gr?.HardBlockBelowFloor != false)
                {
                    breach++;
                    breachSkus.Add($"{pi.ItemCode}({pi.Tier}: {pi.NetMarginPct:0.0}% < {gr?.MinFloorMarginPct ?? 6m:0.0}%)");
                }
                else warn++;
            }
            else if (pi.GuardrailStatus == "Warning")
            {
                warn++;
            }
            else
            {
                pass++;
            }
        }

        await db.SaveChangesAsync();

        var avgMargin = margins.Count > 0 ? Math.Round(margins.Average(), 2) : 0m;
        return new SimulationResult(items.Count, pass, warn, breach, avgMargin, breach > 0, breachSkus);
    }

    private async Task<MarginGuardrail?> EvaluateItemMarginAsync(PriceList list, PriceItem pi, ProductCost? pc)
    {
        if (string.Equals(pi.Tier, "Floor-Guardrail", StringComparison.OrdinalIgnoreCase))
        {
            pi.GuardrailStatus = "Unknown";
            return null;
        }

        if (pc == null)
        {
            pi.GuardrailStatus = "Unknown";
            return null;
        }

        var inferredChannel = list.ChannelCode ?? InferChannelFromTier(pi.Tier);
        var ch = await db.SalesChannelFees.FirstOrDefaultAsync(x => x.OrgId == Org && x.ChannelCode == inferredChannel)
              ?? await db.SalesChannelFees.FirstOrDefaultAsync(x => x.OrgId == Org && x.ChannelCode == "SHOWROOM");
        var gr = await ResolveGuardrailAsync(pc.CategoryCode, inferredChannel, pi.ItemCode);

        var vatRate = pc.VatRatePct;
        var netRev = list.TaxIncluded ? Math.Round(pi.Price / (1m + vatRate / 100m), 0) : pi.Price;
        var varFeePct = ((ch?.PlatformCommissionPct ?? 0m) + (ch?.PaymentFeePct ?? 0m) + (ch?.FreeshipXtraPct ?? 0m)
            + (ch?.VoucherXtraPct ?? 0m) + (ch?.AffiliateDefaultPct ?? 0m) + (ch?.PlatformTaxWithholdingPct ?? 0m)) / 100m;
        var fixedFees = (ch?.PiShipFixedVnd ?? 0m) + (ch?.PackagingCostVnd ?? 0m)
            + Math.Round((ch?.ExpectedReturnRtoPct ?? 0m) / 100m * ((ch?.ReturnLogisticsCostVnd ?? 0m) + (ch?.PackagingCostVnd ?? 0m)), 0);
        var channelFees = Math.Round(pi.Price * varFeePct, 0) + fixedFees;

        var netContribution = netRev - pc.LandedCostVnd - channelFees;
        var netMarginPct = netRev > 0 ? Math.Round(netContribution / netRev * 100m, 2) : 0m;

        var minFloor = gr?.MinFloorMarginPct ?? 6m;
        var warnPct = gr?.WarningMarginPct ?? 12m;
        var breakEvenDenom = Math.Max(0.1m, 1m / (1m + vatRate / 100m) - varFeePct);
        var breakEven = Math.Round((pc.LandedCostVnd + fixedFees) / breakEvenDenom, 0);
        var floorDenom = Math.Max(0.1m, (1m - minFloor / 100m) / (1m + vatRate / 100m) - varFeePct);
        var floorPrice = Math.Round((pc.LandedCostVnd + fixedFees) / floorDenom, 0);

        pi.LandedCostSnapshot = pc.LandedCostVnd;
        pi.ChannelBreakEvenVnd = breakEven;
        pi.NetMarginPct = netMarginPct;
        pi.FloorPriceVnd = floorPrice;
        pi.GuardrailStatus = netMarginPct < 0m ? "CriticalLoss"
            : netMarginPct < minFloor ? "FloorBreach"
            : netMarginPct < warnPct ? "Warning"
            : "Pass";

        return gr;
    }

    private async Task<MarginGuardrail?> ResolveGuardrailAsync(string? categoryCode, string? channelCode, string? itemCode)
    {
        var rules = await db.MarginGuardrails.AsNoTracking().Where(x => x.OrgId == Org && x.IsActive).ToListAsync();
        return rules.FirstOrDefault(r => r.ScopeType == "SKU" && string.Equals(r.ScopeValue, itemCode, StringComparison.OrdinalIgnoreCase))
            ?? rules.FirstOrDefault(r => r.ScopeType == "Channel" && string.Equals(r.ScopeValue, channelCode, StringComparison.OrdinalIgnoreCase))
            ?? rules.FirstOrDefault(r => r.ScopeType == "Category" && string.Equals(r.ScopeValue, categoryCode, StringComparison.OrdinalIgnoreCase))
            ?? rules.FirstOrDefault(r => r.ScopeType == "Global")
            ?? rules.FirstOrDefault();
    }

    private async Task<decimal?> ResolveActiveUnitPriceAsync(string itemCode, string tier)
    {
        var activeIds = await db.PriceLists.AsNoTracking().Where(l => l.OrgId == Org && l.Status == "Active").Select(l => l.Id).ToListAsync();
        if (activeIds.Count == 0) return null;
        return await db.PriceItems
            .Where(i => i.OrgId == Org && activeIds.Contains(i.PriceListId) && i.ItemCode == itemCode && i.Tier == tier)
            .Select(i => (decimal?)i.Price)
            .FirstOrDefaultAsync();
    }

    private static string InferChannelFromTier(string tier)
    {
        if (tier.Contains("TikTok", StringComparison.OrdinalIgnoreCase)) return "TIKTOK";
        if (tier.Contains("Shopee", StringComparison.OrdinalIgnoreCase)) return "SHOPEE";
        if (tier.StartsWith("B2B", StringComparison.OrdinalIgnoreCase)) return "B2B";
        if (tier.Contains("Dealer", StringComparison.OrdinalIgnoreCase)) return "DEALER";
        return "SHOWROOM";
    }

    private static int InferMinQtyFromTier(string tier)
    {
        if (tier.Contains("MOQ200", StringComparison.OrdinalIgnoreCase)) return 200;
        if (tier.Contains("MOQ50", StringComparison.OrdinalIgnoreCase)) return 50;
        if (tier.Contains("MOQ20", StringComparison.OrdinalIgnoreCase)) return 20;
        return 1;
    }

    private async Task WriteAuditAsync(
        string entityName,
        string entityId,
        string? priceListCode,
        string action,
        string? itemCode,
        string? channelCode,
        string? tier,
        decimal? oldPrice,
        decimal? newPrice,
        string actor,
        string reason)
    {
        decimal? deltaPct = oldPrice.HasValue && oldPrice.Value > 0 && newPrice.HasValue
            ? Math.Round((newPrice.Value - oldPrice.Value) / oldPrice.Value * 100m, 2)
            : null;

        db.PriceAuditLogs.Add(new PriceAuditLog
        {
            OrgId = Org,
            EntityName = entityName,
            EntityId = entityId,
            PriceListCode = priceListCode,
            Action = action,
            ItemCode = itemCode,
            ChannelCode = channelCode,
            Tier = tier,
            OldPriceVnd = oldPrice,
            NewPriceVnd = newPrice,
            DeltaPct = deltaPct,
            ActorId = actor,
            ActorRole = "PricingUser",
            Reason = reason,
            CreatedAt = DateTime.UtcNow
        });
        await db.SaveChangesAsync();
    }

    private static object ToListSummary(PriceList l, int itemsCount, int breaches, int warnings, decimal? avgMargin) => new
    {
        l.Code,
        l.Name,
        l.ListType,
        l.ChannelCode,
        l.CustomerTierCode,
        l.RegionCode,
        l.Currency,
        l.TaxIncluded,
        l.Priority,
        l.VersionNo,
        l.ParentPriceListCode,
        l.EffectiveFrom,
        l.EffectiveTo,
        l.Status,
        l.CreatedBy,
        l.SubmittedBy,
        l.SubmittedAt,
        l.ApprovedBy,
        l.ApprovedAt,
        l.Notes,
        items = itemsCount,
        floorBreaches = breaches,
        warningCount = warnings,
        avgNetMarginPct = avgMargin
    };
}
