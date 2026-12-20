export const scenarios = ['销售增长', '成本节约', '融资投资'];
export const matchTypes = ['供需匹配', '资源匹配', '资金匹配'];
export const capitalRoles = {
  needs: ['寻求资金', '寻找项目'],
  resources: ['提供资金', '提供项目'],
};

// The import preview and API both use the complete post-batch index. New
// appointments can follow the signals that refer to them in a single import.
export function businessValidator(index) {
  const jobs = new Map();
  for (const job of index.affiliations.values()) {
    if (job.archived || job.current !== true || !job.companyId) continue;
    if (!jobs.has(job.contactId)) jobs.set(job.contactId, new Set());
    jobs.get(job.contactId).add(job.companyId);
  }
  const optional = (value, choices) => value == null || value === '' || choices.includes(value);
  return (table, row, previous) => {
    if (table === 'companies' && row.businessUnits != null &&
        (!Array.isArray(row.businessUnits) ||
          row.businessUnits.some((name) => typeof name !== 'string' || !name.trim())))
      return '业务板块需要非空的文字列表';
    const signal = table === 'needs' || table === 'resources';
    if ((signal || table === 'affiliations') &&
        row.businessUnit != null && typeof row.businessUnit !== 'string')
      return '业务板块需要填写文字';
    if (!signal) return;
    if (!optional(row.scenario, scenarios)) return '业务场景应为销售增长、成本节约或融资投资';
    if (!optional(row.matchType, matchTypes)) return '请选择有效的匹配类型';
    if (!optional(row.capitalRole, capitalRoles[table])) return '资金角色与需求或资源的方向不符';
    if (row.capitalStage != null && typeof row.capitalStage !== 'string') return '融资阶段需要填写文字';
    if (row.scenario && row.scenario !== '融资投资' &&
        (row.matchType === '资金匹配' || row.capitalRole || row.capitalStage))
      return '资金匹配、资金角色或融资阶段仅适用于融资投资';
    if ((row.capitalRole || row.capitalStage) && row.matchType && row.matchType !== '资金匹配')
      return '填写资金角色或融资阶段时请选择资金匹配';

    const { ownerId, companyId } = row;
    if (companyId == null || companyId === '') return;
    if (!ownerId || !index.companies.has(companyId)) return '请核对归属及关联的公司或组织';
    if (index.companies.has(ownerId) && companyId !== ownerId)
      return '归属为公司或组织时，不能指定其他单位的业务板块';
    // Leaving a position must not erase or prevent editing the historical link.
    if (row.archived || (previous?.ownerId === ownerId && previous.companyId === companyId)) return;
    if (index.companies.get(companyId).archived ||
        (ownerId !== companyId && !jobs.get(ownerId)?.has(companyId)))
      return '请指定联系人目前任职的公司或组织，或先补充现任关系';
  };
}
