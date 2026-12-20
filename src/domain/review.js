// A screening flag for the owner, never a determination of legal eligibility.
const sensitive =
  /证券|基金|金融|上市|投资|ipo|融资|创投|风投|募资|资金方|出资方|提供资金|寻求资金|支付|信贷|银行|外汇|换汇|货币|稳定币|加密|黄金|贵金属|金矿|衍生品|期权|期货|对冲|大宗商品|牌照|博彩|\b(rwa|fx|crypto|web3|forex|investment|venture capital|fundraising|stablecoin|financial|fintech|gambling)\b/i;
export function requiresReview(need, resource, deal) {
  return !!(
    [need, resource, deal].some((r) => r && (r.restricted || r.scenario === '融资投资' ||
      r.matchType === '资金匹配' || r.capitalRole || r.capitalStage)) ||
    sensitive.test(
      [need?.name, need?.tags, need?.notes, resource?.name, resource?.tags, deal?.name]
        .join(' ')
        .normalize('NFKC'),
    )
  );
}
