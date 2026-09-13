import { eq } from 'drizzle-orm';

import type { ContentStatus, ContentType, LocaleCode } from '@knowhub/contracts';

import { ContentRepository } from '../content/content.repository';
import { processRichText } from '../content/rich-text';
import { SearchOutboxWriter } from '../search/search-outbox.writer';
import type { DbClient } from './client';
import type { DemoAccounts } from './seed-demo-accounts';
import type { DemoCategories, DemoTags } from './seed-demo-taxonomy';
import { content_items } from './schema/content.schema';

type ContentLocaleSpec = { title: string; summary: string; paragraphs: string[] };

type ContentSpec = {
  key: string;
  type: ContentType;
  status: ContentStatus;
  author: 'teacher' | 'teacher2';
  categorySlug: string;
  tagSlugs: string[];
  /** Backdates `created_at` so the moderation queue and feed have realistic spread —
   * `in_review` items use this to exercise queue-aging. */
  createdDaysAgo: number;
  locales: Partial<Record<LocaleCode, ContentLocaleSpec>>;
  video?: { url: string; videoId: string; durationSeconds: number };
};

function doc(paragraphs: string[]) {
  return {
    type: 'doc',
    content: paragraphs.map((text) => ({
      type: 'paragraph',
      content: [{ type: 'text', text }],
    })),
  };
}

/**
 * 33 items spanning every `content_status` the schema has, both teachers, all three
 * `content_type`s, and mixed locale coverage (several uz-only, to exercise the fallback
 * path `docs/04-DATA-MODEL.md` calls out). 21 are `published` so the public feed pages
 * paginate past a single page.
 */
const CONTENT_SPECS: ContentSpec[] = [
  // --- demo-math-algebra ---
  {
    key: 'algebra-kvadrat-tenglamalar',
    type: 'post',
    status: 'published',
    author: 'teacher',
    categorySlug: 'demo-math-algebra',
    tagSlugs: ['demo-tag-algebra', 'demo-tag-exam-prep'],
    createdDaysAgo: 40,
    locales: {
      uz: {
        title: 'Kvadrat tenglamalarni yechish usullari',
        summary: 'Diskriminant, to‘liqmas kvadrat tenglama va Vyet teoremasi.',
        paragraphs: [
          'Kvadrat tenglama ax² + bx + c = 0 ko‘rinishida bo‘ladi, bu yerda a ≠ 0.',
          'Diskriminant D = b² - 4ac orqali ildizlar soni aniqlanadi: D > 0 bo‘lsa ikkita, D = 0 bo‘lsa bitta, D < 0 bo‘lsa haqiqiy ildiz yo‘q.',
          'Vyet teoremasi ildizlar yig‘indisi va ko‘paytmasini koeffitsientlar orqali topishga yordam beradi.',
        ],
      },
      ru: {
        title: 'Способы решения квадратных уравнений',
        summary: 'Дискриминант, неполное квадратное уравнение и теорема Виета.',
        paragraphs: [
          'Квадратное уравнение имеет вид ax² + bx + c = 0, где a ≠ 0.',
          'Дискриминант D = b² - 4ac определяет число корней: при D > 0 их два, при D = 0 один, при D < 0 действительных корней нет.',
          'Теорема Виета связывает сумму и произведение корней с коэффициентами уравнения.',
        ],
      },
      en: {
        title: 'Methods for solving quadratic equations',
        summary: 'Discriminant, incomplete quadratics and Vieta’s theorem.',
        paragraphs: [
          'A quadratic equation has the form ax² + bx + c = 0, where a ≠ 0.',
          'The discriminant D = b² - 4ac determines the number of roots: two when D > 0, one when D = 0, none when D < 0.',
          'Vieta’s theorem relates the sum and product of the roots to the equation’s coefficients.',
        ],
      },
    },
  },
  {
    key: 'algebra-chiziqli-tengsizliklar',
    type: 'post',
    status: 'published',
    author: 'teacher',
    categorySlug: 'demo-math-algebra',
    tagSlugs: ['demo-tag-algebra', 'demo-tag-beginner'],
    createdDaysAgo: 35,
    locales: {
      uz: {
        title: 'Chiziqli tengsizliklar va ularning yechimi',
        summary: 'Sonlar o‘qida oraliqlarni belgilash usuli.',
        paragraphs: [
          'Chiziqli tengsizlik ax + b > 0 (yoki <, ≤, ≥) ko‘rinishida bo‘ladi.',
          'Tengsizlikni yechishda ikkala tomonni manfiy songa ko‘paytirganda belgi teskarisiga o‘zgaradi.',
        ],
      },
      ru: {
        title: 'Линейные неравенства и их решение',
        summary: 'Метод интервалов на числовой прямой.',
        paragraphs: [
          'Линейное неравенство имеет вид ax + b > 0 (или <, ≤, ≥).',
          'При умножении обеих частей на отрицательное число знак неравенства меняется на противоположный.',
        ],
      },
    },
  },
  {
    key: 'algebra-progressiyalar',
    type: 'post',
    status: 'in_review',
    author: 'teacher',
    categorySlug: 'demo-math-algebra',
    tagSlugs: ['demo-tag-algebra', 'demo-tag-advanced'],
    createdDaysAgo: 1,
    locales: {
      uz: {
        title: 'Arifmetik va geometrik progressiyalar',
        summary: 'Progressiya hadlari va yig‘indisini topish formulalari.',
        paragraphs: [
          'Arifmetik progressiyada har bir had oldingisiga bir xil songa qo‘shish orqali topiladi.',
          'Geometrik progressiyada esa har bir had oldingisini bir xil songa ko‘paytirish orqali topiladi.',
        ],
      },
    },
  },
  {
    key: 'algebra-funksiya-grafiklari',
    type: 'post',
    status: 'draft',
    author: 'teacher',
    categorySlug: 'demo-math-algebra',
    tagSlugs: ['demo-tag-algebra'],
    createdDaysAgo: 2,
    locales: {
      uz: {
        title: 'Funksiya grafiklarini yasash (qoralama)',
        summary: 'Chiziqli va kvadratik funksiyalar grafiklari — hali tugallanmagan.',
        paragraphs: ['Bu maqola hali yozilmoqda: funksiya grafiklarini yasash bosqichlari.'],
      },
    },
  },
  // --- demo-math-geometry ---
  {
    key: 'geometriya-uchburchaklar',
    type: 'post',
    status: 'published',
    author: 'teacher',
    categorySlug: 'demo-math-geometry',
    tagSlugs: ['demo-tag-geometry', 'demo-tag-exam-prep'],
    createdDaysAgo: 50,
    locales: {
      uz: {
        title: 'Uchburchaklarning turlari va xossalari',
        summary: 'Teng yonli, teng tomonli va to‘g‘ri burchakli uchburchaklar.',
        paragraphs: [
          'Uchburchak uchta tomon va uchta burchakdan iborat geometrik shakl.',
          'Pifagor teoremasi to‘g‘ri burchakli uchburchakning tomonlari orasidagi bog‘lanishni ifodalaydi.',
        ],
      },
      ru: {
        title: 'Виды и свойства треугольников',
        summary: 'Равнобедренные, равносторонние и прямоугольные треугольники.',
        paragraphs: [
          'Треугольник — геометрическая фигура с тремя сторонами и тремя углами.',
          'Теорема Пифагора описывает связь между сторонами прямоугольного треугольника.',
        ],
      },
      en: {
        title: 'Types and properties of triangles',
        summary: 'Isosceles, equilateral and right triangles.',
        paragraphs: [
          'A triangle is a geometric shape with three sides and three angles.',
          'The Pythagorean theorem relates the sides of a right triangle.',
        ],
      },
    },
  },
  {
    key: 'geometriya-video-dars',
    type: 'video',
    status: 'published',
    author: 'teacher',
    categorySlug: 'demo-math-geometry',
    tagSlugs: ['demo-tag-geometry', 'demo-tag-video-lesson'],
    createdDaysAgo: 20,
    video: {
      url: 'https://www.youtube.com/watch?v=demoGeom0001',
      videoId: 'demoGeom0001',
      durationSeconds: 900,
    },
    locales: {
      uz: {
        title: 'Video dars: aylana va doira',
        summary: 'Aylana uzunligi va doira yuzini hisoblash.',
        paragraphs: [
          'Ushbu video darsda aylana uzunligi va doira yuzi formulalari tushuntiriladi.',
        ],
      },
      ru: {
        title: 'Видеоурок: окружность и круг',
        summary: 'Вычисление длины окружности и площади круга.',
        paragraphs: ['В этом видеоуроке объясняются формулы длины окружности и площади круга.'],
      },
    },
  },
  {
    key: 'geometriya-vektorlar',
    type: 'post',
    status: 'rejected',
    author: 'teacher',
    categorySlug: 'demo-math-geometry',
    tagSlugs: ['demo-tag-geometry'],
    createdDaysAgo: 15,
    locales: {
      uz: {
        title: 'Vektorlar ustida amallar',
        summary: 'Vektorlarni qo‘shish va ko‘paytirish — qayta ishlash talab etiladi.',
        paragraphs: ['Vektorlarni qo‘shish parallelogramm qoidasi asosida bajariladi.'],
      },
    },
  },
  {
    key: 'geometriya-perimetr-yuza',
    type: 'post',
    status: 'published',
    author: 'teacher',
    categorySlug: 'demo-math-geometry',
    tagSlugs: ['demo-tag-geometry', 'demo-tag-beginner'],
    createdDaysAgo: 12,
    locales: {
      uz: {
        title: 'Ko‘pburchaklarning perimetri va yuzi',
        summary: 'Kvadrat, to‘g‘ri to‘rtburchak va trapetsiya formulalari.',
        paragraphs: ['Har bir ko‘pburchak uchun perimetr va yuza formulalari bor.'],
      },
    },
  },
  // --- demo-math ---
  {
    key: 'matematika-tarixi',
    type: 'post',
    status: 'published',
    author: 'teacher2',
    categorySlug: 'demo-math',
    tagSlugs: ['demo-tag-beginner'],
    createdDaysAgo: 60,
    locales: {
      uz: {
        title: 'Matematika fanining rivojlanish tarixi',
        summary: 'Qadimgi Yunoniston va Markaziy Osiyo olimlarining hissasi.',
        paragraphs: [
          'Al-Xorazmiy algebra faniga asos solgan olimlardan biri hisoblanadi.',
          'Qadimgi Yunon matematiklari geometriya sohasida katta yutuqlarga erishishgan.',
        ],
      },
      ru: {
        title: 'История развития математики',
        summary: 'Вклад учёных Древней Греции и Средней Азии.',
        paragraphs: [
          'Аль-Хорезми считается одним из основателей алгебры как науки.',
          'Древнегреческие математики достигли больших успехов в геометрии.',
        ],
      },
    },
  },
  {
    key: 'matematika-olimpiada-tayyorgarlik',
    type: 'post',
    status: 'published',
    author: 'teacher2',
    categorySlug: 'demo-math',
    tagSlugs: ['demo-tag-olympiad', 'demo-tag-advanced'],
    createdDaysAgo: 8,
    locales: {
      uz: {
        title: 'Matematik olimpiadaga tayyorgarlik ko‘rish',
        summary: 'Nostandart masalalarni yechish strategiyalari.',
        paragraphs: ['Olimpiada masalalari odatda bir necha usulni birlashtirishni talab qiladi.'],
      },
    },
  },
  {
    key: 'matematika-arxiv-dars',
    type: 'post',
    status: 'archived',
    author: 'teacher2',
    categorySlug: 'demo-math',
    tagSlugs: ['demo-tag-beginner'],
    createdDaysAgo: 200,
    locales: {
      uz: {
        title: 'Eski dastur bo‘yicha son tushunchasi',
        summary: 'Arxivlangan dars — yangi dastur bilan almashtirilgan.',
        paragraphs: ['Bu dars eski o‘quv dasturi asosida tayyorlangan va endi arxivlangan.'],
      },
      ru: {
        title: 'Понятие числа по старой программе',
        summary: 'Архивный урок — заменён новой программой.',
        paragraphs: ['Этот урок подготовлен по старой программе и теперь архивирован.'],
      },
    },
  },
  // --- demo-science-physics ---
  {
    key: 'fizika-nyuton-qonunlari',
    type: 'post',
    status: 'published',
    author: 'teacher',
    categorySlug: 'demo-science-physics',
    tagSlugs: ['demo-tag-mechanics', 'demo-tag-exam-prep'],
    createdDaysAgo: 45,
    locales: {
      uz: {
        title: 'Nyutonning uchta qonuni',
        summary: 'Inersiya, kuch va o‘zaro ta’sir qonunlari.',
        paragraphs: [
          'Birinchi qonun jism tashqi kuch ta’sir etmaguncha tinch holatda yoki tekis harakatda qolishini aytadi.',
          'Ikkinchi qonun F = ma formulasi orqali kuch, massa va tezlanish orasidagi bog‘liqlikni ifodalaydi.',
          'Uchinchi qonun har bir ta’sirga teng va qarama-qarshi aks ta’sir mavjudligini bildiradi.',
        ],
      },
      ru: {
        title: 'Три закона Ньютона',
        summary: 'Законы инерции, силы и взаимодействия.',
        paragraphs: [
          'Первый закон гласит, что тело сохраняет покой или равномерное движение без внешней силы.',
          'Второй закон F = ma связывает силу, массу и ускорение.',
          'Третий закон утверждает, что каждому действию соответствует равное противодействие.',
        ],
      },
      en: {
        title: 'Newton’s three laws of motion',
        summary: 'The laws of inertia, force and interaction.',
        paragraphs: [
          'The first law states a body stays at rest or in uniform motion unless acted on by a force.',
          'The second law, F = ma, relates force, mass and acceleration.',
          'The third law states every action has an equal and opposite reaction.',
        ],
      },
    },
  },
  {
    key: 'fizika-video-energiya',
    type: 'video',
    status: 'published',
    author: 'teacher',
    categorySlug: 'demo-science-physics',
    tagSlugs: ['demo-tag-mechanics', 'demo-tag-video-lesson'],
    createdDaysAgo: 18,
    video: {
      url: 'https://www.youtube.com/watch?v=demoPhys0001',
      videoId: 'demoPhys0001',
      durationSeconds: 720,
    },
    locales: {
      uz: {
        title: 'Video dars: kinetik va potensial energiya',
        summary: 'Energiya saqlanish qonuni misollar bilan.',
        paragraphs: [
          'Ushbu darsda kinetik va potensial energiya orasidagi almashinuv ko‘rsatiladi.',
        ],
      },
    },
  },
  {
    key: 'fizika-termodinamika',
    type: 'post',
    status: 'in_review',
    author: 'teacher',
    categorySlug: 'demo-science-physics',
    tagSlugs: ['demo-tag-advanced'],
    createdDaysAgo: 3,
    locales: {
      uz: {
        title: 'Termodinamikaning asosiy qonunlari',
        summary: 'Issiqlik, ish va ichki energiya tushunchalari.',
        paragraphs: [
          'Termodinamikaning birinchi qonuni energiya saqlanish qonunining bir ko‘rinishidir.',
        ],
      },
    },
  },
  {
    key: 'fizika-optika',
    type: 'post',
    status: 'published',
    author: 'teacher',
    categorySlug: 'demo-science-physics',
    tagSlugs: ['demo-tag-beginner'],
    createdDaysAgo: 6,
    locales: {
      uz: {
        title: 'Yorug‘lik va optika asoslari',
        summary: 'Nur sinishi va aks etish qonunlari.',
        paragraphs: ['Yorug‘lik bir muhitdan ikkinchisiga o‘tganda sinish hodisasi yuz beradi.'],
      },
      ru: {
        title: 'Основы света и оптики',
        summary: 'Законы преломления и отражения света.',
        paragraphs: ['При переходе света из одной среды в другую происходит преломление.'],
      },
    },
  },
  // --- demo-science-biology ---
  {
    key: 'biologiya-hujayra',
    type: 'post',
    status: 'published',
    author: 'teacher2',
    categorySlug: 'demo-science-biology',
    tagSlugs: ['demo-tag-genetics', 'demo-tag-beginner'],
    createdDaysAgo: 55,
    locales: {
      uz: {
        title: 'Hujayraning tuzilishi va vazifalari',
        summary: 'Yadro, mitoxondriya va hujayra membranasi.',
        paragraphs: [
          'Hujayra barcha tirik organizmlarning eng kichik tuzilma va vazifa birligidir.',
          'Yadro hujayraning genetik axborotini saqlaydi va uni boshqaradi.',
        ],
      },
      ru: {
        title: 'Строение и функции клетки',
        summary: 'Ядро, митохондрии и клеточная мембрана.',
        paragraphs: [
          'Клетка — наименьшая структурная и функциональная единица всех живых организмов.',
          'Ядро хранит генетическую информацию клетки и управляет её процессами.',
        ],
      },
    },
  },
  {
    key: 'biologiya-genetika-galereya',
    type: 'photo_gallery',
    status: 'published',
    author: 'teacher2',
    categorySlug: 'demo-science-biology',
    tagSlugs: ['demo-tag-genetics'],
    createdDaysAgo: 25,
    locales: {
      uz: {
        title: 'Genetika sxemalari to‘plami',
        summary: 'DNK tuzilishi va irsiylanish sxemalari (rasmlar tez orada qo‘shiladi).',
        paragraphs: ['Bu galereya genetika mavzusidagi sxemalarni jamlaydi.'],
      },
    },
  },
  {
    key: 'biologiya-ekologiya',
    type: 'post',
    status: 'rejected',
    author: 'teacher2',
    categorySlug: 'demo-science-biology',
    tagSlugs: ['demo-tag-beginner'],
    createdDaysAgo: 10,
    locales: {
      uz: {
        title: 'Ekotizim va biologik muvozanat',
        summary: 'Manbalar yetarli asoslanmagan — qayta ko‘rib chiqish kerak.',
        paragraphs: ['Ekotizimda organizmlar bir-biri va muhit bilan uzviy bog‘langan.'],
      },
    },
  },
  {
    key: 'biologiya-odam-anatomiyasi',
    type: 'post',
    status: 'published',
    author: 'teacher2',
    categorySlug: 'demo-science-biology',
    tagSlugs: ['demo-tag-exam-prep'],
    createdDaysAgo: 5,
    locales: {
      uz: {
        title: 'Odam anatomiyasiga kirish',
        summary: 'Tayanch-harakat va nafas olish tizimlari.',
        paragraphs: ['Inson tanasi bir-biri bilan bog‘langan bir necha tizimlardan iborat.'],
      },
    },
  },
  // --- demo-science ---
  {
    key: 'fan-metodologiyasi',
    type: 'post',
    status: 'published',
    author: 'teacher',
    categorySlug: 'demo-science',
    tagSlugs: ['demo-tag-beginner'],
    createdDaysAgo: 70,
    locales: {
      uz: {
        title: 'Ilmiy metod: kuzatish va tajriba',
        summary: 'Gipoteza qo‘yish va uni tekshirish bosqichlari.',
        paragraphs: ['Ilmiy metod kuzatish, gipoteza, tajriba va xulosa bosqichlaridan iborat.'],
      },
      ru: {
        title: 'Научный метод: наблюдение и эксперимент',
        summary: 'Этапы выдвижения и проверки гипотезы.',
        paragraphs: ['Научный метод включает наблюдение, гипотезу, эксперимент и вывод.'],
      },
    },
  },
  {
    key: 'fan-yangiliklari-qoralama',
    type: 'post',
    status: 'draft',
    author: 'teacher',
    categorySlug: 'demo-science',
    tagSlugs: [],
    createdDaysAgo: 1,
    locales: {
      uz: {
        title: 'Fan-texnika yangiliklari (qoralama)',
        summary: 'Hali tugallanmagan sharh maqolasi.',
        paragraphs: ['Bu yerga so‘nggi fan-texnika yangiliklari haqida sharh yoziladi.'],
      },
    },
  },
  {
    key: 'fan-tajriba-xavfsizligi',
    type: 'post',
    status: 'published',
    author: 'teacher',
    categorySlug: 'demo-science',
    tagSlugs: ['demo-tag-practice'],
    createdDaysAgo: 4,
    locales: {
      uz: {
        title: 'Laboratoriya tajribalarida xavfsizlik qoidalari',
        summary: 'Kimyoviy va fizik tajribalarda ehtiyot choralari.',
        paragraphs: ['Har qanday tajribadan oldin xavfsizlik qoidalari bilan tanishish shart.'],
      },
      ru: {
        title: 'Правила безопасности при лабораторных опытах',
        summary: 'Меры предосторожности в химических и физических опытах.',
        paragraphs: ['Перед любым экспериментом необходимо ознакомиться с правилами безопасности.'],
      },
    },
  },
  // --- demo-languages-english ---
  {
    key: 'english-tenses',
    type: 'post',
    status: 'published',
    author: 'teacher2',
    categorySlug: 'demo-languages-english',
    tagSlugs: ['demo-tag-grammar', 'demo-tag-exam-prep'],
    createdDaysAgo: 48,
    locales: {
      uz: {
        title: 'Ingliz tili zamonlari: to‘liq qo‘llanma',
        summary: 'Present, Past va Future zamonlarining qo‘llanilishi.',
        paragraphs: [
          'Ingliz tilida 12 ta asosiy zamon shakli mavjud.',
          'Har bir zamon ma’lum vaqt va holatlarni ifodalash uchun ishlatiladi.',
        ],
      },
      ru: {
        title: 'Времена английского языка: полное руководство',
        summary: 'Использование времён Present, Past и Future.',
        paragraphs: [
          'В английском языке существует 12 основных временных форм.',
          'Каждое время используется для выражения определённого момента или ситуации.',
        ],
      },
      en: {
        title: 'English tenses: the complete guide',
        summary: 'How the Present, Past and Future tenses are used.',
        paragraphs: [
          'English has twelve main tense forms.',
          'Each tense expresses a particular point in time or situation.',
        ],
      },
    },
  },
  {
    key: 'english-vocabulary-travel',
    type: 'post',
    status: 'published',
    author: 'teacher2',
    categorySlug: 'demo-languages-english',
    tagSlugs: ['demo-tag-vocabulary', 'demo-tag-beginner'],
    createdDaysAgo: 30,
    locales: {
      uz: {
        title: 'Sayohat mavzusidagi so‘zlar',
        summary: 'Aeroport, mehmonxona va transport bilan bog‘liq lug‘at.',
        paragraphs: ['Sayohat paytida tez-tez ishlatiladigan so‘z va iboralar to‘plami.'],
      },
      ru: {
        title: 'Лексика на тему путешествий',
        summary: 'Слова об аэропорте, отеле и транспорте.',
        paragraphs: ['Подборка слов и фраз, часто используемых во время путешествий.'],
      },
    },
  },
  {
    key: 'english-idioms-review',
    type: 'post',
    status: 'in_review',
    author: 'teacher2',
    categorySlug: 'demo-languages-english',
    tagSlugs: ['demo-tag-advanced'],
    createdDaysAgo: 6,
    locales: {
      uz: {
        title: 'Ingliz tilidagi keng tarqalgan idiomalar',
        summary: 'Kundalik nutqda ishlatiladigan iboralar.',
        paragraphs: ['Idiomalarni tushunish tabiiy nutqni tushunishda katta yordam beradi.'],
      },
    },
  },
  {
    key: 'english-video-pronunciation',
    type: 'video',
    status: 'published',
    author: 'teacher2',
    categorySlug: 'demo-languages-english',
    tagSlugs: ['demo-tag-video-lesson', 'demo-tag-beginner'],
    createdDaysAgo: 14,
    video: {
      url: 'https://www.youtube.com/watch?v=demoEng0001',
      videoId: 'demoEng0001',
      durationSeconds: 600,
    },
    locales: {
      uz: {
        title: 'Video dars: to‘g‘ri talaffuz',
        summary: 'Inglizcha tovushlarni to‘g‘ri talaffuz qilish mashqlari.',
        paragraphs: ['Ushbu videoda ingliz tilidagi qiyin tovushlar talaffuzi mashq qilinadi.'],
      },
    },
  },
  // --- demo-languages ---
  {
    key: 'ona-tili-imlo',
    type: 'post',
    status: 'published',
    author: 'teacher2',
    categorySlug: 'demo-languages',
    tagSlugs: ['demo-tag-grammar'],
    createdDaysAgo: 65,
    locales: {
      uz: {
        title: 'Ona tili: imlo qoidalari',
        summary: 'Bosh harflar va tinish belgilaridan foydalanish.',
        paragraphs: ['To‘g‘ri imlo yozma nutqning tushunarli bo‘lishi uchun muhim ahamiyatga ega.'],
      },
    },
  },
  {
    key: 'tarjima-nazariyasi-qoralama',
    type: 'post',
    status: 'draft',
    author: 'teacher2',
    categorySlug: 'demo-languages',
    tagSlugs: [],
    createdDaysAgo: 2,
    locales: {
      uz: {
        title: 'Tarjima nazariyasiga kirish (qoralama)',
        summary: 'Hali yakunlanmagan darslik loyihasi.',
        paragraphs: ['Tarjima nazariyasi bo‘yicha darslik ustida ish olib borilmoqda.'],
      },
    },
  },
  {
    key: 'tillarni-oz-ozidan-organish',
    type: 'post',
    status: 'rejected',
    author: 'teacher2',
    categorySlug: 'demo-languages',
    tagSlugs: ['demo-tag-beginner'],
    createdDaysAgo: 9,
    locales: {
      uz: {
        title: 'Chet tilini o‘z-o‘zidan o‘rganish usullari',
        summary: 'Manbalar aniq ko‘rsatilmagan — qayta yozish kerak.',
        paragraphs: ['Mustaqil til o‘rganishda muntazamlik eng muhim omillardan biridir.'],
      },
    },
  },
  {
    key: 'tillar-galereya',
    type: 'photo_gallery',
    status: 'published',
    author: 'teacher2',
    categorySlug: 'demo-languages',
    tagSlugs: ['demo-tag-beginner'],
    createdDaysAgo: 22,
    locales: {
      uz: {
        title: 'Dunyo tillari xaritasi to‘plami',
        summary: 'Turli til oilalarini aks ettiruvchi sxemalar (rasmlar tez orada).',
        paragraphs: ['Bu galereya dunyo til oilalarini vizual tarzda tanishtiradi.'],
      },
    },
  },
  {
    key: 'nutq-madaniyati-review',
    type: 'post',
    status: 'in_review',
    author: 'teacher2',
    categorySlug: 'demo-languages',
    tagSlugs: ['demo-tag-practice'],
    createdDaysAgo: 10,
    locales: {
      uz: {
        title: 'Nutq madaniyati asoslari',
        summary: 'Og‘zaki va yozma nutqda odob-axloq me’yorlari.',
        paragraphs: ['Nutq madaniyati muloqot sifatini belgilovchi muhim ko‘nikmadir.'],
      },
    },
  },
  {
    key: 'tillar-arxiv-dars',
    type: 'post',
    status: 'archived',
    author: 'teacher2',
    categorySlug: 'demo-languages',
    tagSlugs: [],
    createdDaysAgo: 180,
    locales: {
      uz: {
        title: 'Eski alifbo darsi (arxiv)',
        summary: 'Yangi dastur bilan almashtirilgan eski material.',
        paragraphs: ['Bu material eski o‘quv dasturi asosida tuzilgan va endi arxivlangan.'],
      },
    },
  },
  {
    key: 'til-testlariga-tayyorgarlik',
    type: 'post',
    status: 'published',
    author: 'teacher2',
    categorySlug: 'demo-languages-english',
    tagSlugs: ['demo-tag-exam-prep', 'demo-tag-advanced'],
    createdDaysAgo: 3,
    locales: {
      uz: {
        title: 'Xalqaro til sertifikatlariga tayyorgarlik',
        summary: 'IELTS va boshqa imtihonlar uchun maslahatlar.',
        paragraphs: ['Xalqaro imtihonlarga tayyorgarlik muntazam mashq qilishni talab qiladi.'],
      },
      ru: {
        title: 'Подготовка к международным языковым сертификатам',
        summary: 'Советы для IELTS и других экзаменов.',
        paragraphs: ['Подготовка к международным экзаменам требует регулярной практики.'],
      },
    },
  },
];

export type DemoContentItem = {
  id: string;
  key: string;
  status: ContentStatus;
  categorySlug: string;
  author: 'teacher' | 'teacher2';
};

export type DemoContentResult = {
  items: DemoContentItem[];
};

/**
 * Creates every `content_items` row for the demo catalogue. Runs once — guarded by
 * `seedDemoDatabase`'s top-level sentinel check, not by a per-item existence check — so
 * every insert here is a plain, unconditional write (`docs/07-DEVOPS.md`/this task's own
 * report explains the guard).
 */
export async function seedDemoContent(
  client: DbClient,
  accounts: DemoAccounts,
  categories: DemoCategories,
  tags: DemoTags,
): Promise<DemoContentResult> {
  const repo = new ContentRepository(client, new SearchOutboxWriter());
  const items: DemoContentItem[] = [];

  for (const spec of CONTENT_SPECS) {
    const localeEntries = Object.entries(spec.locales) as [LocaleCode, ContentLocaleSpec][];
    const [originalLocale] = localeEntries[0]!;
    const authorId = accounts[spec.author].userId;
    const categoryId = categories[spec.categorySlug];
    if (!categoryId) {
      throw new Error(`seedDemoContent: unknown category ${spec.categorySlug}`);
    }

    const item = await repo.insertItem({
      authorId,
      categoryId,
      type: spec.type,
      originalLocale,
      accessLevel: 'public',
      videoProvider: spec.type === 'video' ? 'youtube' : undefined,
      videoUrl: spec.video?.url ?? undefined,
      videoId: spec.video?.videoId ?? undefined,
    });

    for (const [locale, text] of localeEntries) {
      const rich = processRichText(doc(text.paragraphs));
      await repo.upsertTranslation({
        contentId: item.id,
        locale,
        title: text.title,
        slug: `${spec.key}-${locale}`,
        summary: text.summary,
        bodyJson: rich.bodyJson,
        bodyHtml: rich.bodyHtml,
        bodyText: rich.bodyText,
      });
    }

    if (spec.type === 'video' && spec.video) {
      await client.db
        .update(content_items)
        .set({ readingTimeMinutes: null })
        .where(eq(content_items.id, item.id));
    }

    // Backdate `created_at` for realistic feed/queue ordering — no repository method
    // exposes this (every real write path uses `now()`), so a direct, seed-only UPDATE
    // is the only way; not a schema or DDL change.
    const createdAt = new Date(Date.now() - spec.createdDaysAgo * 24 * 60 * 60 * 1000);
    await client.db.update(content_items).set({ createdAt }).where(eq(content_items.id, item.id));

    // Tags are attached BEFORE any publish transition, never after: `publishItem`
    // enqueues the `search_outbox` row for THIS item as part of the same transition, and
    // `ContentRepository#attachContentTag`/`publishItem` both read `content_tags` live —
    // attaching afterward would let the outbox row get drained (indexed) before the tags
    // exist, producing a tagless search document for an item that does have tags.
    for (const tagSlug of spec.tagSlugs) {
      const tagId = tags[tagSlug];
      if (tagId) {
        await repo.attachContentTag(item.id, tagId);
      }
    }

    let finalStatus: ContentStatus = 'draft';
    if (spec.status === 'in_review') {
      await repo.updateItem(item.id, { status: 'in_review' });
      finalStatus = 'in_review';
    } else if (spec.status === 'published') {
      await repo.updateItem(item.id, { status: 'in_review' });
      const published = await repo.publishItem(item.id, new Date());
      if (!published) {
        throw new Error(`seedDemoContent: publish failed for ${spec.key}`);
      }
      finalStatus = 'published';
    } else if (spec.status === 'rejected') {
      await repo.updateItem(item.id, { status: 'in_review' });
      const rejected = await repo.rejectItem(item.id);
      if (!rejected) {
        throw new Error(`seedDemoContent: reject failed for ${spec.key}`);
      }
      finalStatus = 'rejected';
    } else if (spec.status === 'archived') {
      await repo.updateItem(item.id, { status: 'in_review' });
      const published = await repo.publishItem(item.id, new Date());
      if (!published) {
        throw new Error(`seedDemoContent: publish-before-archive failed for ${spec.key}`);
      }
      const archived = await repo.archiveItem(item.id);
      if (!archived) {
        throw new Error(`seedDemoContent: archive failed for ${spec.key}`);
      }
      finalStatus = 'archived';
    }

    items.push({
      id: item.id,
      key: spec.key,
      status: finalStatus,
      categorySlug: spec.categorySlug,
      author: spec.author,
    });
  }

  return { items };
}
