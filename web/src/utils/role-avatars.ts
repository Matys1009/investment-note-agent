import charlieMungerAvatar from '../assets/charliemunger-avatar.webp';
import contrarianInvestorAvatar from '../assets/contrarianinvestor-avatar.webp';
import financialReportAnalystAvatar from '../assets/financialreportanalyst-avatar.webp';
import industryStrategistAvatar from '../assets/industrystrategist-avatar.webp';
import peterLynchAvatar from '../assets/peterlynch-avatar.webp';
import shortTermTraderAvatar from '../assets/shorttermtrader-avatar.webp';
import signalChiefAvatar from '../assets/signalchief-avatar.webp';
import valuationAnalystAvatar from '../assets/valuationanalyst-avatar.webp';
import warrenBuffettAvatar from '../assets/warrenbuffett-avatar.webp';

export const FINANCIAL_SKILL_AVATARS: Readonly<Record<string, string>> = {
  '查理·芒格': charlieMungerAvatar,
  '沃伦·巴菲特': warrenBuffettAvatar,
  '彼得·林奇': peterLynchAvatar,
};

export const RESEARCH_ROLE_AVATARS: Readonly<Record<string, string>> = {
  industry_strategist: industryStrategistAvatar,
  financial_report_analyst: financialReportAnalystAvatar,
  valuation_analyst: valuationAnalystAvatar,
  signal_chief: signalChiefAvatar,
  short_term_trader: shortTermTraderAvatar,
  contrarian_investor: contrarianInvestorAvatar,
};

const ROLE_AVATAR_URLS = [
  ...Object.values(FINANCIAL_SKILL_AVATARS),
  ...Object.values(RESEARCH_ROLE_AVATARS),
];

const preloadedRoleAvatarImages: HTMLImageElement[] = [];
let roleAvatarPreloadStarted = false;

export function preloadRoleAvatars(): void {
  if (roleAvatarPreloadStarted || typeof Image === 'undefined') return;
  roleAvatarPreloadStarted = true;

  ROLE_AVATAR_URLS.forEach((src) => {
    const avatar = new Image();
    avatar.decoding = 'async';
    avatar.src = src;
    preloadedRoleAvatarImages.push(avatar);
    void avatar.decode?.().catch(() => undefined);
  });
}
