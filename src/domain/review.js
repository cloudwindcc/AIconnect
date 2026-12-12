// A screening flag for the owner, never a determination of legal eligibility.
const sensitive =
  /证券|基金|金融|上市|投资|ipo|融资|支付|信贷|银行|外汇|换汇|货币|稳定币|加密|黄金|贵金属|金矿|衍生品|期权|期货|对冲|大宗商品|牌照|博彩|\b(rwa|fx|crypto|web3|forex|investment|fundraising|stablecoin|financial|fintech|gambling)\b/i;
export function requiresReview(need, resource, deal) {
  return !!(
    need?.restricted ||
    resource?.restricted ||
    deal?.restricted ||
    sensitive.test(
      [need?.name, need?.tags, need?.notes, resource?.name, resource?.tags, deal?.name]
        .join(' ')
        .normalize('NFKC'),
    )
  );
}
