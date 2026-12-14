// The header names that each field goes by, in the usual languages of the ad networks. Within a
// field the earlier alias wins, so "Campaign name" beats "Campaign ID".
import { CURRENCY_CODES } from './currencies.mts';
import type { SpendField } from './types.mts';

export const ALIASES: Readonly<Record<SpendField, readonly string[]>> = {
  day: [
    'day', 'date', 'reporting starts', 'start time', 'by day', 'stat time day',
    'дата', 'день', 'начало отчетности',
    'fecha', 'día', 'inicio del informe',
    'data', 'dia', 'início dos relatórios',
    'datum', 'berichtsbeginn',
    'jour', 'début des rapports',
    'tarih', 'gün',
    '日期',
  ],
  campaign: [
    'campaign name', 'campaign', 'campaign id',
    'название кампании', 'кампания',
    'nombre de la campaña', 'campaña',
    'nome da campanha', 'campanha',
    'kampagnenname', 'kampagne',
    'nom de la campagne', 'campagne',
    'kampanya adı', 'kampanya',
    '广告系列', '推广计划',
    // A report per ad names its rows by title or name.
    'ad name', 'ad title', 'title', 'name',
  ],
  adSet: [
    'ad set name', 'ad set', 'ad group name', 'ad group', 'ad squad name', 'ad squad',
    'название группы объявлений', 'группа объявлений',
    'nombre del conjunto de anuncios', 'conjunto de anuncios',
    'nome do conjunto de anúncios', 'conjunto de anúncios',
    'name der anzeigengruppe', 'anzeigengruppe',
    "nom de l'ensemble de publicités", 'ensemble de publicités',
    'reklam seti adı', 'reklam seti',
    '广告组',
  ],
  spend: [
    'amount spent', 'spend', 'cost', 'spent', 'total spent', 'money',
    'израсходованная сумма', 'сумма затрат', 'расход', 'затраты',
    'importe gastado', 'gasto', 'coste', 'costo',
    'valor usado', 'valor gasto', 'custo',
    'ausgegebener betrag', 'kosten',
    'montant dépensé', 'coût',
    'harcanan tutar', 'harcama', 'maliyet',
    '花费', '费用',
  ],
  currency: ['currency', 'currency code', 'валюта', 'moneda', 'moeda', 'währung', 'devise', 'para birimi', '货币'],
};

const BRACKETS = /\([^)]*\)|\[[^\]]*\]|（[^）]*）/g;
const MARKS = /\p{M}/gu;

/** The words of a header that break a tie between two amount columns. */
export const SPEND_WORDS: ReadonlySet<string> = new Set(
  (
    'spent spend cost amount budget charged money израсходованная сумма затрат затраты расход бюджет importe gastado ' +
    'gasto coste costo presupuesto valor custo orcamento ausgegebener betrag kosten montant depense cout harcanan tutar ' +
    'harcama maliyet butce'
  ).split(' '),
);

/** The words of a header that name a count, so that its whole numbers are never Spend. */
export const COUNT_WORDS: ReadonlySet<string> = new Set(
  'views impressions impr clicks shows reach installs показы клики просмотры impresiones clics impressoes cliques impressionen klicks gosterim tıklama'.split(' '),
);

/** The words of a header that name an id. */
export const ID_WORDS: ReadonlySet<string> = new Set(['id', 'ids', 'ид']);

/** A CJK header has no spaces, so these words count anywhere in it. */
const CJK_SPEND = ['花费', '费用', '预算', '消耗'];

/** The words of a header in lower case without accents, brackets kept. */
export const headerWords = (header: string): string[] =>
  header
    .normalize('NFKD')
    .replace(MARKS, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '');

export const namesSpend = (header: string): boolean =>
  headerWords(header).some((word) => SPEND_WORDS.has(word)) || CJK_SPEND.some((word) => header.includes(word));

/** The words that a Spend header ends with that never name its currency. */
export const HEADER_WORDS: ReadonlySet<string> = new Set([
  ...SPEND_WORDS,
  ...Object.values(ALIASES).flatMap((aliases) => aliases.flatMap(headerWords)),
  ...headerWords(
    'used paid charged net gross total sum estimated actual daily overall spent cost ' +
      'итого всего использовано оплачено списано чистый валовой оценка фактический ежедневный общий ' +
      'usado pagado cobrado neto bruto total suma estimado real diario gastado ' +
      'pago cobrado líquido bruto soma estimado diário gasto ' +
      'verwendet bezahlt berechnet netto brutto gesamt summe geschätzt tatsächlich täglich ausgegeben ' +
      'utilisé payé facturé net brut somme estimé réel quotidien dépensé ' +
      'kullanılan ödenen tahsil net brüt toplam tahmini gerçek günlük harcanan',
  ),
]);

/** Lower case, with accents, bracketed parts and currency codes stripped and spaces collapsed. */
export function normaliseHeader(header: string): string {
  const words = header
    .replace(BRACKETS, ' ')
    .normalize('NFKD')
    .replace(MARKS, '')
    .replace(/[,:;$€£₽₹₺]/g, ' ')
    .split(/\s+/)
    .filter((word) => word !== '' && !CURRENCY_CODES.has(word.toUpperCase()));
  return words.join(' ').toLowerCase();
}

const LOOKUP = new Map<string, { field: SpendField; rank: number }>();
for (const [field, aliases] of Object.entries(ALIASES) as [SpendField, readonly string[]][]) {
  aliases.forEach((alias, rank) => {
    const key = normaliseHeader(alias);
    if (!LOOKUP.has(key)) LOOKUP.set(key, { field, rank });
  });
}

/** The field that a header names and the rank of its alias within that field, or null. */
export function aliasOf(header: string): { field: SpendField; rank: number } | null {
  return LOOKUP.get(normaliseHeader(header)) ?? null;
}
