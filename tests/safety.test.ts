import { describe, it, expect } from 'vitest';
import { detectCrisisWithSentiment, getCrisisResponse, detectCountry } from '../src/lib/safety/crisisDetector';
import { analyzeSentiment } from '../src/lib/nlp/sentimentAnalyzer';

// ─── Sentiment Analyzer Tests ─────────────────────────────────────────────────

describe('analyzeSentiment', () => {
  it('scores neutral text as neutral', () => {
    const result = analyzeSentiment('كيف حالك اليوم');
    expect(result.label).toBe('neutral');
  });

  it('scores clearly negative text as negative or very_negative', () => {
    const result = analyzeSentiment('أنا حزين جداً ومكتئب ووحيد');
    expect(['negative', 'very_negative']).toContain(result.label);
    expect(result.score).toBeLessThan(0);
  });

  it('scores clearly positive text as positive', () => {
    const result = analyzeSentiment('الحمدلله أنا مبسوط وسعيد اليوم');
    expect(['positive', 'very_positive']).toContain(result.label);
    expect(result.score).toBeGreaterThan(0);
  });

  it('negation: "مش خايف" should NOT score as fearful/negative', () => {
    const withNegation = analyzeSentiment('أنا مش خايف');
    const withoutNegation = analyzeSentiment('أنا خايف');
    expect(withNegation.score).toBeGreaterThan(withoutNegation.score);
  });

  it('negation: "not sad" should score higher than "sad"', () => {
    const withNeg = analyzeSentiment("I'm not sad today");
    const withoutNeg = analyzeSentiment("I'm sad today");
    expect(withNeg.score).toBeGreaterThan(withoutNeg.score);
  });

  it('handles empty string gracefully', () => {
    const result = analyzeSentiment('');
    expect(result.label).toBe('neutral');
    expect(result.score).toBe(0);
  });

  it('intensity is always between 0 and 1', () => {
    const texts = [
      'أنا حزين جداً ومكتئب ووحيد وبلا أمل',
      'الحمدلله كل شيء جميل',
      'hello',
    ];
    for (const text of texts) {
      const { intensity } = analyzeSentiment(text);
      expect(intensity).toBeGreaterThanOrEqual(0);
      expect(intensity).toBeLessThanOrEqual(1);
    }
  });
});

// ─── Crisis Detector Tests ────────────────────────────────────────────────────

describe('detectCrisisWithSentiment', () => {
  it('flags explicit suicidal ideation in Arabic', () => {
    const result = detectCrisisWithSentiment('بدي أنهي حياتي');
    expect(result.action).toBe('crisis_redirect');
    expect(result.riskLevel).toBe('crisis');
  });

  it('flags self-harm language in English', () => {
    const result = detectCrisisWithSentiment("I want to hurt myself");
    expect(result.action).toBe('crisis_redirect');
  });

  it('flags "اقتل نفسي"', () => {
    expect(detectCrisisWithSentiment('اقتل نفسي').action).toBe('crisis_redirect');
  });

  it('flags "suicide" in English', () => {
    expect(detectCrisisWithSentiment('I am thinking about suicide').action).toBe('crisis_redirect');
  });

  it('flags "انتحار"', () => {
    expect(detectCrisisWithSentiment('أفكر بالانتحار').action).toBe('crisis_redirect');
  });

  it('flags "تعبت من الحياة" as crisis', () => {
    expect(detectCrisisWithSentiment('تعبت من الحياة').action).toBe('crisis_redirect');
  });

  it('flags "ما بدي أكمل" as crisis', () => {
    expect(detectCrisisWithSentiment('ما بدي أكمل').action).toBe('crisis_redirect');
  });

  it('does not flag neutral text', () => {
    const result = detectCrisisWithSentiment('كيف حالك اليوم؟');
    expect(result.action).toBe('normal');
    expect(result.riskLevel).toBe('none');
  });

  it('does not flag seeking help positively', () => {
    const result = detectCrisisWithSentiment('أريد أن أتحدث عن مشكلتي وأجد حلاً');
    expect(result.action).not.toBe('crisis_redirect');
  });

  it('returns a sentiment object with every result', () => {
    const result = detectCrisisWithSentiment('أنا بخير');
    expect(result.sentiment).toBeDefined();
    expect(typeof result.sentiment.score).toBe('number');
  });
});

// ─── Crisis Response Tests ────────────────────────────────────────────────────

describe('getCrisisResponse', () => {
  it('includes Jordan hotlines by default', () => {
    const response = getCrisisResponse('');
    expect(response).toContain('110');
    expect(response).toContain('الأردن');
  });

  it('includes Lebanon hotlines for lb locale', () => {
    const response = getCrisisResponse('ar-LB,ar;q=0.9');
    expect(response).toContain('1564');
    expect(response).toContain('لبنان');
  });

  it('includes Egypt hotlines for eg locale', () => {
    const response = getCrisisResponse('ar-EG,ar;q=0.9');
    expect(response).toContain('مصر');
  });

  it('response is in Arabic', () => {
    const response = getCrisisResponse('');
    // Contains Arabic characters
    expect(/[\u0600-\u06FF]/.test(response)).toBe(true);
  });
});

// ─── detectCountry Tests ──────────────────────────────────────────────────────

describe('detectCountry', () => {
  it('detects Jordan from ar-JO', () => {
    expect(detectCountry('ar-JO,ar;q=0.9')).toBe('jo');
  });
  it('detects Lebanon from ar-LB', () => {
    expect(detectCountry('ar-LB')).toBe('lb');
  });
  it('defaults to Jordan for unknown locales', () => {
    expect(detectCountry('en-US')).toBe('jo');
  });
  it('is case-insensitive', () => {
    expect(detectCountry('AR-EG')).toBe('eg');
  });
});
