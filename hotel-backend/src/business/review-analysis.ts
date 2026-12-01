import { SentimentLabel } from '../generated/prisma/client.js';
const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
const topics: Record<string, string[]> = {
  'Vệ sinh': ['ve sinh', 'ban thiu', 'sach', 'mui', 'moc', 'clean', 'dirty'],
  'Nhân viên': ['nhan vien', 'thai do', 'le tan', 'phuc vu', 'staff', 'reception'],
  'Tiện nghi': [
    'dieu hoa',
    'wifi',
    'nuoc nong',
    'tien nghi',
    'thiet bi',
    'air condition',
  ],
  'Tiếng ồn': ['on ao', 'tieng on', 'cach am', 'noise', 'noisy'],
  'Vị trí': ['vi tri', 'trung tam', 'di chuyen', 'location'],
  'Thanh toán': ['thanh toan', 'hoa don', 'gia', 'phu thu', 'payment'],
};
export function analyzeReview(rating: number, content: string) {
  const text = normalize(content);
  const negative = [
    'khong tot',
    'khong sach',
    'that vong',
    'ban thiu',
    'te',
    'kho chiu',
    'khong hai long',
    'poor',
    'dirty',
    'bad',
  ];
  const positive = [
    'rat tot',
    'sach se',
    'hai long',
    'than thien',
    'tuyet voi',
    'excellent',
    'comfortable',
  ];
  let score = (rating - 3) / 2;
  for (const word of negative)
    if (new RegExp(`(^|[^a-z0-9])${word}([^a-z0-9]|$)`).test(text)) score -= 0.15;
  for (const word of positive)
    if (
      new RegExp(`(^|[^a-z0-9])${word}([^a-z0-9]|$)`).test(text) &&
      !text.includes(`khong ${word}`)
    )
      score += 0.1;
  score = Math.max(-1, Math.min(1, score));
  return {
    sentimentLabel:
      score >= 0.25
        ? SentimentLabel.POSITIVE
        : score <= -0.25
          ? SentimentLabel.NEGATIVE
          : SentimentLabel.NEUTRAL,
    sentimentScore: Number(score.toFixed(2)),
    sentimentModelVersion: 'rating-keywords-v1',
    sentimentProcessedAt: new Date(),
    topics: Object.entries(topics)
      .filter(([, words]) =>
        words.some((word) => new RegExp(`(^|[^a-z0-9])${word}([^a-z0-9]|$)`).test(text)),
      )
      .map(([topic]) => topic),
  };
}