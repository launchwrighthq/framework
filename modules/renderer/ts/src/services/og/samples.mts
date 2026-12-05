// Sample props of every og template in seven locales, for `lw renderer preview` and the gate test.
// A locale without its own text takes the English text, so its direction and fonts still show.
import { svgDataUri } from './image.mts';

type Locale = 'en' | 'ru' | 'ar' | 'ja' | 'pt-BR' | 'he' | 'fa';

/** The locales with their own sample text. */
export const SAMPLE_LOCALES: readonly Locale[] = ['en', 'ru', 'ar', 'ja', 'pt-BR', 'he', 'fa'];

/** Abstract cover art: a gradient sky, a sun and two hills. 1600x1000, the sun at 72% across. */
const COVER = svgDataUri(
  '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000" viewBox="0 0 1600 1000">' +
    '<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1e3a8a"/><stop offset="0.6" stop-color="#db2777"/><stop offset="1" stop-color="#f59e0b"/></linearGradient>' +
    '<radialGradient id="g" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#fef3c7"/><stop offset="1" stop-color="#fbbf24"/></radialGradient></defs>' +
    '<rect width="1600" height="1000" fill="url(#s)"/><circle cx="1150" cy="430" r="170" fill="url(#g)"/>' +
    '<path d="M0 760 Q 400 560 800 720 T 1600 660 V 1000 H 0 Z" fill="#7c2d12" opacity="0.85"/>' +
    '<path d="M0 860 Q 500 700 1000 840 T 1600 820 V 1000 H 0 Z" fill="#431407"/></svg>',
);

/** A product shot: a pair of headphones on a soft studio floor. 1000x1000. */
const PRODUCT = svgDataUri(
  '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000" viewBox="0 0 1000 1000">' +
    '<defs><linearGradient id="b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e0e7ff"/><stop offset="1" stop-color="#fce7f3"/></linearGradient>' +
    '<linearGradient id="p" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#334155"/><stop offset="1" stop-color="#0f172a"/></linearGradient></defs>' +
    '<rect width="1000" height="1000" fill="url(#b)"/><ellipse cx="500" cy="840" rx="330" ry="40" fill="#0f172a" opacity="0.15"/>' +
    '<path d="M230 560 C 230 300 360 190 500 190 C 640 190 770 300 770 560" fill="none" stroke="url(#p)" stroke-width="54" stroke-linecap="round"/>' +
    '<rect x="170" y="500" width="170" height="290" rx="80" fill="url(#p)"/><rect x="660" y="500" width="170" height="290" rx="80" fill="url(#p)"/>' +
    '<rect x="205" y="560" width="100" height="170" rx="50" fill="#6366f1"/><rect x="695" y="560" width="100" height="170" rx="50" fill="#6366f1"/></svg>',
);

/** A portrait: a person in a round frame on a warm background. 600x600, the face at 50% across, 40% down. */
const AVATAR = svgDataUri(
  '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">' +
    '<defs><linearGradient id="a" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fde68a"/><stop offset="1" stop-color="#f472b6"/></linearGradient></defs>' +
    '<rect width="600" height="600" fill="url(#a)"/><path d="M110 600 C 120 440 210 380 300 380 C 390 380 480 440 490 600 Z" fill="#1e293b"/>' +
    '<circle cx="300" cy="245" r="110" fill="#b45309"/><path d="M188 240 C 180 140 250 105 300 105 C 370 105 425 150 412 245 C 390 180 330 170 300 170 C 260 170 210 190 188 240 Z" fill="#1c1917"/></svg>',
);

const cover = { src: COVER, focus: { x: 0.72, y: 0.43 } };
const avatar = { src: AVATAR, focus: { x: 0.5, y: 0.4 } };
const product = { src: PRODUCT, focus: { x: 0.5, y: 0.55 } };
const site = 'example.com';

type Samples = Record<Locale, Record<string, unknown>>;

const page: Samples = {
  en: { eyebrow: 'Documentation', title: 'Ship og:images with no design work', subtitle: 'Eight templates on your brand tokens, in every locale, right-to-left included.' },
  ru: { eyebrow: 'Документация', title: 'Картинки og:image без работы дизайнера', subtitle: 'Восемь шаблонов на токенах вашего бренда, на всех языках, включая письмо справа налево.' },
  ar: { eyebrow: 'التوثيق', title: 'صور og:image بلا أي عمل تصميم', subtitle: 'ثمانية قوالب على ألوان علامتك التجارية، بكل اللغات، ومنها الكتابة من اليمين إلى اليسار.' },
  ja: { eyebrow: 'ドキュメント', title: 'デザイン作業なしで og:image を作成', subtitle: 'ブランドのトークンで作る8つのテンプレート。右から左に書く言語にも対応。' },
  'pt-BR': { eyebrow: 'Documentação', title: 'Imagens og:image sem trabalho de design', subtitle: 'Oito modelos com as cores da sua marca, em todos os idiomas, inclusive da direita para a esquerda.' },
  he: { eyebrow: 'תיעוד', title: 'תמונות og:image בלי עבודת עיצוב', subtitle: 'שמונה תבניות על צבעי המותג שלך, בכל השפות, כולל כתיבה מימין לשמאל.' },
  fa: { eyebrow: 'مستندات', title: 'تصویرهای og:image بدون کار طراحی', subtitle: 'هشت قالب با رنگ‌های برند شما، به همهٔ زبان‌ها، از جمله نوشتار راست به چپ.' },
};

const article: Samples = {
  en: { category: 'Engineering', title: 'How we cut cold starts by 80% with a shared font cache and content hashes', author: { name: 'Maya Fischer' }, date: '11 Nov 2026', readingTime: '6 min read' },
  ru: { category: 'Разработка', title: 'Как мы сократили холодный старт на 80% с общим кэшем шрифтов и хэшами содержимого', author: { name: 'Мария Фишер' }, date: '11 нояб. 2026 г.', readingTime: '6 мин чтения' },
  ar: { category: 'الهندسة', title: 'كيف خفضنا زمن التشغيل البارد بنسبة 80% بذاكرة خطوط مشتركة وبصمات المحتوى', author: { name: 'مايا فيشر' }, date: '11 نوفمبر 2026', readingTime: 'قراءة 6 دقائق' },
  ja: { category: 'エンジニアリング', title: '共有フォントキャッシュとコンテンツハッシュでコールドスタートを80%短縮した方法', author: { name: 'マヤ・フィッシャー' }, date: '2026年11月11日', readingTime: '6分で読めます' },
  'pt-BR': { category: 'Engenharia', title: 'Como reduzimos a partida a frio em 80% com cache de fontes compartilhado e hashes de conteúdo', author: { name: 'Maya Fischer' }, date: '11 de nov. de 2026', readingTime: '6 min de leitura' },
  he: { category: 'הנדסה', title: 'איך קיצרנו את זמן ההפעלה הקרה ב־80% עם מטמון גופנים משותף', author: { name: 'מאיה פישר' }, date: '11 בנוב׳ 2026', readingTime: '6 דקות קריאה' },
  fa: { category: 'مهندسی', title: 'چگونه زمان راه‌اندازی سرد را با حافظهٔ مشترک قلم‌ها ۸۰٪ کم کردیم', author: { name: 'مایا فیشر' }, date: '۱۱ نوامبر ۲۰۲۶', readingTime: '۶ دقیقه مطالعه' },
};

const quote: Samples = {
  en: { quote: 'The best og:image is the one nobody had to design, and everybody wants to click.', author: { name: 'Daniel Okafor', role: 'Head of Growth, Northwind' } },
  ru: { quote: 'Лучшая картинка для ссылки та, которую никто не рисовал, а нажать хочется всем.', author: { name: 'Даниэль Окафор', role: 'Руководитель роста, Northwind' } },
  ar: { quote: 'أفضل صورة للرابط هي التي لم يصممها أحد، ويرغب الجميع في النقر عليها.', author: { name: 'دانيال أوكافور', role: 'رئيس النمو، Northwind' } },
  ja: { quote: '最高のリンク画像は、誰もデザインしていないのに、誰もがクリックしたくなるものです。', author: { name: 'ダニエル・オカフォー', role: 'Northwind グロース責任者' } },
  'pt-BR': { quote: 'A melhor imagem de link é a que ninguém precisou desenhar e todo mundo quer clicar.', author: { name: 'Daniel Okafor', role: 'Head de Crescimento, Northwind' } },
  he: { quote: 'תמונת הקישור הטובה ביותר היא זו שאף אחד לא עיצב, וכולם רוצים ללחוץ עליה.', author: { name: 'דניאל אוקפור', role: 'ראש תחום צמיחה, Northwind' } },
  fa: { quote: 'بهترین تصویر پیوند همانی است که کسی طراحی‌اش نکرده و همه می‌خواهند رویش کلیک کنند.', author: { name: 'دانیل اوکافور', role: 'مدیر رشد، Northwind' } },
};

const productText: Samples = {
  en: { name: 'Aurora Wireless Headphones', price: '$129', compareAt: '$179', rating: { value: 4.6, label: '4.6 · 2,184 reviews' }, badge: 'Free shipping' },
  ru: { name: 'Беспроводные наушники Aurora', price: '9 990 ₽', compareAt: '13 990 ₽', rating: { value: 4.6, label: '4,6 · 2 184 отзыва' }, badge: 'Бесплатная доставка' },
  ar: { name: 'سماعات Aurora اللاسلكية', price: '٤٨٤ ر.س', compareAt: '٦٧٢ ر.س', rating: { value: 4.6, label: '٤٫٦ · ٢٬١٨٤ مراجعة' }, badge: 'شحن مجاني' },
  ja: { name: 'Aurora ワイヤレスヘッドホン', price: '¥19,800', compareAt: '¥26,800', rating: { value: 4.6, label: '4.6・2,184件のレビュー' }, badge: '送料無料' },
  'pt-BR': { name: 'Fones sem fio Aurora', price: 'R$ 649', compareAt: 'R$ 899', rating: { value: 4.6, label: '4,6 · 2.184 avaliações' }, badge: 'Frete grátis' },
  he: { name: 'אוזניות אלחוטיות Aurora', price: '479 ₪', compareAt: '649 ₪', rating: { value: 4.6, label: '4.6 · 2,184 ביקורות' }, badge: 'משלוח חינם' },
  fa: { name: 'هدفون بی‌سیم Aurora', price: '۴٬۹۰۰٬۰۰۰ تومان', compareAt: '۶٬۵۰۰٬۰۰۰ تومان', rating: { value: 4.6, label: '۴٫۶ · ۲٬۱۸۴ نظر' }, badge: 'ارسال رایگان' },
};

const plans = (t: string, rows: Array<[string, string, string, string[], string?]>): Record<string, unknown> => ({
  title: t,
  plans: rows.map(([name, price, period, features, badge]) => ({ name, price, ...(period === '' ? {} : { period }), features, ...(badge === undefined ? {} : { badge, highlight: true }) })),
});

const pricing: Samples = {
  en: plans('Simple pricing for every team', [
    ['Starter', '$0', '/month', ['1 project', 'Community support']],
    ['Pro', '$29', '/month', ['Unlimited projects', 'Custom domains', 'Priority support'], 'Most popular'],
    ['Business', '$99', '/month', ['SSO and audit log', '99.9% uptime SLA']],
  ]),
  ru: plans('Простые тарифы для любой команды', [
    ['Старт', '0 ₽', '/мес', ['1 проект', 'Поддержка сообщества']],
    ['Про', '2 900 ₽', '/мес', ['Проекты без ограничений', 'Свои домены', 'Приоритетная поддержка'], 'Популярный'],
    ['Бизнес', '9 900 ₽', '/мес', ['SSO и журнал аудита', 'SLA 99,9%']],
  ]),
  ar: plans('أسعار بسيطة لكل فريق', [
    ['البداية', '٠ $', '/شهريًا', ['مشروع واحد', 'دعم المجتمع']],
    ['الاحترافية', '٢٩ $', '/شهريًا', ['مشاريع بلا حدود', 'نطاقات مخصصة', 'دعم ذو أولوية'], 'الأكثر شيوعًا'],
    ['الأعمال', '٩٩ $', '/شهريًا', ['دخول موحد وسجل تدقيق', 'توفر بنسبة ٩٩٫٩٪']],
  ]),
  ja: plans('すべてのチームにシンプルな料金', [
    ['スターター', '¥0', '/月', ['1プロジェクト', 'コミュニティサポート']],
    ['プロ', '¥4,400', '/月', ['プロジェクト無制限', 'カスタムドメイン', '優先サポート'], '人気'],
    ['ビジネス', '¥14,800', '/月', ['SSOと監査ログ', '稼働率99.9%のSLA']],
  ]),
  'pt-BR': plans('Preços simples para qualquer equipe', [
    ['Inicial', 'R$ 0', '/mês', ['1 projeto', 'Suporte da comunidade']],
    ['Pro', 'R$ 149', '/mês', ['Projetos ilimitados', 'Domínios próprios', 'Suporte prioritário'], 'Mais popular'],
    ['Empresas', 'R$ 499', '/mês', ['SSO e log de auditoria', 'SLA de 99,9%']],
  ]),
  he: plans('תמחור פשוט לכל צוות', [
    ['התחלה', '0 ₪', '/לחודש', ['פרויקט אחד', 'תמיכת קהילה']],
    ['מקצועי', '99 ₪', '/לחודש', ['פרויקטים ללא הגבלה', 'דומיינים מותאמים', 'תמיכה מועדפת'], 'הכי פופולרי'],
    ['עסקי', '349 ₪', '/לחודש', ['SSO ויומן ביקורת', 'זמינות של 99.9%']],
  ]),
  fa: plans('قیمت ساده برای هر تیم', [
    ['شروع', 'رایگان', '', ['یک پروژه', 'پشتیبانی انجمن']],
    ['حرفه‌ای', '۲۹ دلار', '/ماه', ['پروژهٔ نامحدود', 'دامنهٔ اختصاصی', 'پشتیبانی ویژه'], 'محبوب‌ترین'],
    ['کسب‌وکار', '۹۹ دلار', '/ماه', ['ورود یکپارچه و گزارش ممیزی', 'دسترس‌پذیری ۹۹٫۹٪']],
  ]),
};

const stat3 = (rows: Array<[string, string]>): Array<{ value: string; label: string }> => rows.map(([value, label]) => ({ value, label }));

const profile: Samples = {
  en: { name: 'Lena Park', handle: '@lenapark', bio: 'Designer and founder. Writing about type, colour and calm software.', stats: stat3([['12.4K', 'Followers'], ['318', 'Posts'], ['4.9', 'Rating']]) },
  ru: { name: 'Лена Пак', handle: '@lenapark', bio: 'Дизайнер и основательница. Пишу о шрифтах, цвете и спокойном софте.', stats: stat3([['12,4 тыс.', 'Подписчики'], ['318', 'Публикации'], ['4,9', 'Рейтинг']]) },
  ar: { name: 'لينا بارك', handle: '@lenapark', bio: 'مصممة ومؤسسة. أكتب عن الخطوط والألوان والبرمجيات الهادئة.', stats: stat3([['١٢٫٤ ألف', 'متابع'], ['٣١٨', 'منشور'], ['٤٫٩', 'تقييم']]) },
  ja: { name: 'パク・レナ', handle: '@lenapark', bio: 'デザイナー、創業者。書体と色と穏やかなソフトウェアについて書いています。', stats: stat3([['1.2万', 'フォロワー'], ['318', '投稿'], ['4.9', '評価']]) },
  'pt-BR': { name: 'Lena Park', handle: '@lenapark', bio: 'Designer e fundadora. Escrevo sobre tipografia, cor e software tranquilo.', stats: stat3([['12,4 mil', 'Seguidores'], ['318', 'Posts'], ['4,9', 'Avaliação']]) },
  he: { name: 'לנה פארק', handle: '@lenapark', bio: 'מעצבת ומייסדת. כותבת על טיפוגרפיה, צבע ותוכנה רגועה.', stats: stat3([['12.4K', 'עוקבים'], ['318', 'פוסטים'], ['4.9', 'דירוג']]) },
  fa: { name: 'لنا پارک', handle: '@lenapark', bio: 'طراح و بنیان‌گذار. دربارهٔ حروف، رنگ و نرم‌افزار آرام می‌نویسم.', stats: stat3([['۱۲٫۴ هزار', 'دنبال‌کننده'], ['۳۱۸', 'پست'], ['۴٫۹', 'امتیاز']]) },
};

const event: Samples = {
  en: { title: 'Launchwright Summit 2026: building AI products that last', date: 'Wednesday, 18 November 2026', time: '09:30 – 18:00 CET', place: 'Springfield, Example Congress Centre', month: 'NOV', day: '18', cta: 'Register free' },
  ru: { title: 'Саммит Launchwright 2026: ИИ-продукты, которые живут долго', date: 'Среда, 18 ноября 2026', time: '09:30–18:00 CET', place: 'Спрингфилд, конгресс-центр Example', month: 'НОЯБ', day: '18', cta: 'Регистрация бесплатна' },
  ar: { title: 'قمة Launchwright 2026: منتجات ذكاء اصطناعي تدوم', date: 'الأربعاء 18 نوفمبر 2026', time: 'من 09:30 إلى 18:00 بتوقيت وسط أوروبا', place: 'سبرينغفيلد، مركز Example للمؤتمرات', month: 'نوفمبر', day: '18', cta: 'سجّل مجانًا' },
  ja: { title: 'Launchwright サミット 2026：長く使われるAIプロダクトをつくる', date: '2026年11月18日（水）', time: '9:30〜18:00 CET', place: 'Example 会議センター', month: '11月', day: '18', cta: '無料で登録' },
  'pt-BR': { title: 'Launchwright Summit 2026: produtos de IA que duram', date: 'Quarta-feira, 18 de novembro de 2026', time: '09h30 – 18h00 CET', place: 'Springfield, Example Congress Centre', month: 'NOV', day: '18', cta: 'Inscrição gratuita' },
  he: { title: 'כנס Launchwright 2026: מוצרי בינה מלאכותית שמחזיקים מעמד', date: 'יום רביעי, 18 בנובמבר 2026', time: '09:30–18:00 CET', place: 'ספרינגפילד, מרכז הכנסים Example', month: 'נוב׳', day: '18', cta: 'הרשמה חינם' },
  fa: { title: 'همایش Launchwright ۲۰۲۶: محصولات هوش مصنوعی ماندگار', date: 'چهارشنبه ۲۷ آبان ۱۴۰۵', time: '۹:۳۰ تا ۱۸:۰۰ CET', place: 'اسپرینگفیلد، مرکز همایش Example', month: 'آبان', day: '۲۷', cta: 'ثبت‌نام رایگان' },
};

const stat4 = (title: string, subtitle: string, rows: Array<[string, string, string, 'up' | 'down', boolean?]>): Record<string, unknown> => ({
  title,
  subtitle,
  stats: rows.map(([value, label, delta, trend, positive]) => ({ value, label, delta, trend, ...(positive === undefined ? {} : { positive }) })),
});

const stats: Samples = {
  en: stat4('Q3 2026 in numbers', 'Growth across every market', [
    ['48.2K', 'Active users', '+12%', 'up'],
    ['$1.4M', 'Revenue', '+8.5%', 'up'],
    ['99.98%', 'Uptime', '+0.02%', 'up'],
    ['1.2s', 'Median render', '–0.3s', 'down', true],
  ]),
  ru: stat4('III квартал 2026 в цифрах', 'Рост на всех рынках', [
    ['48,2 тыс.', 'Активные пользователи', '+12%', 'up'],
    ['1,4 млн $', 'Выручка', '+8,5%', 'up'],
    ['99,98%', 'Доступность', '+0,02%', 'up'],
    ['1,2 с', 'Медианный рендер', '–0,3 с', 'down', true],
  ]),
  ar: stat4('الربع الثالث 2026 بالأرقام', 'نمو في كل الأسواق', [
    ['٤٨٫٢ ألف', 'مستخدم نشط', '+١٢٪', 'up'],
    ['١٫٤ مليون $', 'الإيرادات', '+٨٫٥٪', 'up'],
    ['٩٩٫٩٨٪', 'زمن التشغيل', '+٠٫٠٢٪', 'up'],
    ['١٫٢ ث', 'متوسط زمن العرض', '–٠٫٣ ث', 'down', true],
  ]),
  ja: stat4('2026年第3四半期の数字', 'すべての市場で成長', [
    ['4.8万', 'アクティブユーザー', '+12%', 'up'],
    ['1.4億円', '売上', '+8.5%', 'up'],
    ['99.98%', '稼働率', '+0.02%', 'up'],
    ['1.2秒', 'レンダリング中央値', '–0.3秒', 'down', true],
  ]),
  'pt-BR': stat4('O 3º tri de 2026 em números', 'Crescimento em todos os mercados', [
    ['48,2 mil', 'Usuários ativos', '+12%', 'up'],
    ['R$ 7,1 mi', 'Receita', '+8,5%', 'up'],
    ['99,98%', 'Disponibilidade', '+0,02%', 'up'],
    ['1,2 s', 'Render mediano', '–0,3 s', 'down', true],
  ]),
  he: stat4('רבעון 3 של 2026 במספרים', 'צמיחה בכל השווקים', [
    ['48.2K', 'משתמשים פעילים', '+12%', 'up'],
    ['5.2M ₪', 'הכנסות', '+8.5%', 'up'],
    ['99.98%', 'זמינות', '+0.02%', 'up'],
    ['1.2 ש׳', 'זמן רינדור חציוני', '–0.3 ש׳', 'down', true],
  ]),
  fa: stat4('فصل سوم ۲۰۲۶ در عدد', 'رشد در همهٔ بازارها', [
    ['۴۸٫۲ هزار', 'کاربر فعال', '+۱۲٪', 'up'],
    ['۱٫۴ میلیون دلار', 'درآمد', '+۸٫۵٪', 'up'],
    ['۹۹٫۹۸٪', 'دسترس‌پذیری', '+۰٫۰۲٪', 'up'],
    ['۱٫۲ ثانیه', 'میانهٔ رندر', '–۰٫۳ ثانیه', 'down', true],
  ]),
};

const TEXT: Record<string, Samples> = { 'og.page': page, 'og.article': article, 'og.quote': quote, 'og.product': productText, 'og.pricing': pricing, 'og.profile': profile, 'og.event': event, 'og.stats': stats };

const IMAGES: Record<string, (p: Record<string, unknown>) => Record<string, unknown>> = {
  'og.article': (p) => ({ ...p, cover, author: { ...(p.author as object), avatar } }),
  'og.quote': (p) => ({ ...p, author: { ...(p.author as object), avatar } }),
  'og.product': (p) => ({ ...p, image: product }),
  'og.profile': (p) => ({ ...p, avatar, verified: true }),
  'og.event': (p) => ({ ...p, cover }),
};

/** The language of a locale with its own samples: `pt-BR` stays, `ar-EG` gives `ar`, `de` gives `en`. */
function sampleLocale(locale: string): Locale {
  const exact = SAMPLE_LOCALES.find((l) => l.toLowerCase() === locale.toLowerCase());
  if (exact !== undefined) return exact;
  const lang = locale.toLowerCase().split(/[-_]/)[0] ?? '';
  return SAMPLE_LOCALES.find((l) => l === lang) ?? (lang === 'pt' ? 'pt-BR' : 'en');
}

/** The sample props of a template (`og.article` or `og.article.wide`) in a locale, with the site label and the images. */
export function sampleProps(template: string, locale: string): Record<string, unknown> {
  const base = template.replace(/\.wide$/, '');
  const text = TEXT[base];
  if (text === undefined) return { site };
  const p = { ...text[sampleLocale(locale)], site };
  return IMAGES[base]?.(p) ?? p;
}
