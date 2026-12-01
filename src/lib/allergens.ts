// Allergens shown on the next-bake card and each night's page. Set per event
// in its YAML (`allergens`, `mayContain`). `found` spots them in a recipe's
// ingredients, so the build can stop if one isn't labeled (see checkAllergens).

export const ALLERGENS = ['wheat', 'milk', 'eggs', 'peanuts', 'tree nuts', 'sesame', 'soy', 'coconut', 'fish', 'shellfish'] as const;
export type Allergen = (typeof ALLERGENS)[number];

const dot = (cx: number, cy: number, r = 1.1) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="currentColor" stroke="none"/>`;

/** 24×24 line icons, drawn with currentColor. */
export const ICONS: Record<Allergen, string> = {
  wheat:
    '<path d="M12 21.5V8"/><path d="M12 8.2c-2-1.6-2-3.7 0-5.7 2 2 2 4.1 0 5.7z"/><path d="M12 13.2c-2.9.1-4.6-1.4-4.8-4.3 2.9 0 4.6 1.5 4.8 4.3zM12 13.2c2.9.1 4.6-1.4 4.8-4.3-2.9 0-4.6 1.5-4.8 4.3zM12 18.2c-2.9.1-4.6-1.4-4.8-4.3 2.9 0 4.6 1.5 4.8 4.3zM12 18.2c2.9.1 4.6-1.4 4.8-4.3-2.9 0-4.6 1.5-4.8 4.3z"/>',
  milk: '<path d="M9.5 2.8h5v3l2 3.4v10.3a1.7 1.7 0 0 1-1.7 1.7H9.2a1.7 1.7 0 0 1-1.7-1.7V9.2l2-3.4z"/><path d="M9.5 5.8h5M7.5 13c1.5-1.2 3-1.2 4.5 0s3 1.2 4.5 0"/>',
  eggs: '<path d="M12 2.8c3.7 0 6.7 5.7 6.7 10.6a6.7 6.7 0 0 1-13.4 0C5.3 8.5 8.3 2.8 12 2.8z"/><circle cx="12" cy="14" r="2.6"/>',
  peanuts:
    '<path d="M12 2.6c2.7 0 4.6 1.9 4.6 4.4 0 2.2-1.3 2.9-1.3 4.4s1.8 2.4 1.8 5c0 2.9-2.3 5-5.1 5s-5.1-2.1-5.1-5c0-2.6 1.8-3.5 1.8-5S7.4 9.200 7.4 7c0-2.500 1.900-4.400 4.600-4.400z"/>' +
    dot(10.6, 6.4, 0.9) + dot(13.4, 8, 0.9) + dot(10.4, 15.4, 0.9) + dot(13.6, 14.8, 0.9) + dot(12, 18, 0.9),
  'tree nuts':
    '<path d="M4.600 10.500c0-3.600 3.300-6 7.400-6s7.400 2.400 7.400 6z"/><path d="M6.200 10.500c0 5 2.300 8.500 5.800 11 3.500-2.500 5.800-6 5.800-11M12 4.500V2.300"/>',
  sesame:
    '<path d="M8 3.200c2 2.500 2.800 4 2.800 5.500a2.800 2.800 0 0 1-5.600 0C5.200 7.200 6 5.700 8 3.200zM16.500 6.500c2 2.500 2.800 4 2.800 5.500a2.800 2.800 0 0 1-5.600 0c0-1.500.8-3 2.800-5.500zM9.800 12.800c2 2.500 2.800 4 2.800 5.500a2.800 2.800 0 0 1-5.600 0c0-1.500.8-3 2.800-5.500z"/>',
  soy: '<path d="M3.800 20.200C2.600 12 9 4 20.200 3.800 20.400 14 13 21.400 3.800 20.200z"/><circle cx="8.600" cy="15.400" r="1.900"/><circle cx="12.300" cy="11.700" r="1.900"/><circle cx="16" cy="8" r="1.700"/>',
  coconut: '<circle cx="12" cy="12" r="9"/>' + dot(9.200, 9, 1.300) + dot(14.400, 8.600, 1.300) + dot(12, 13, 1.300),
  fish: '<path d="M3 12c3-4.500 9-6 14-1.500l4-3v9l-4-3C12 18 6 16.500 3 12z"/>' + dot(7.500, 11.300),
  shellfish: '<path d="M12 20.500L3.500 11a8.500 8.500 0 0 1 17 0zM12 20.500V3M12 20.500L7.500 4.200M12 20.500l4.500-16.300"/>',
};

const PLAIN = /\b(?:rice|tapioca|almond|coconut|oat|corn|potato) flour\b|\b(?:coconut|oat|soy|almond|rice) (?:milk|cream)\b|\bpeanut butter\b|\b(?:cocoa|shea) butter\b|\bcream of tartar\b/gi;
const PATTERNS: [Allergen, RegExp, boolean][] = [
  // [allergen, pattern, ignore look-alikes such as rice flour or coconut milk]
  ['wheat', /\b(?:flour|wheat|cake mix|pie crusts?|semolina|graham|puff pastry|phyllo|filo|breadcrumbs?)\b/i, true],
  ['milk', /\b(?:milk|buttermilk|butter|cream|cheese|yogurt|ghee|dulce de leche|mascarpone|ricotta)\b/i, true],
  ['eggs', /\b(?:eggs?|meringue|mayonnaise)\b/i, false],
  ['peanuts', /\bpeanuts?\b/i, false],
  ['tree nuts', /\b(?:pecans?|walnuts?|almonds?|hazelnuts?|pistachios?|cashews?|macadamias?|pralines?|nutella|marzipan)\b/i, false],
  ['sesame', /\b(?:sesame|tahini|halva)\b/i, false],
  ['soy', /\b(?:soy|tofu|miso|edamame)\b/i, false],
  ['coconut', /\bcoconut\b/i, false],
  ['fish', /\b(?:fish|anchov(?:y|ies)|salmon|tuna)\b/i, false],
  ['shellfish', /\b(?:shrimp|prawns?|crab|lobster|oysters?)\b/i, false],
];

export function found(ingredients: string[]): Allergen[] {
  return PATTERNS.filter(([, re, plain]) => ingredients.some((i) => re.test(plain ? i.replace(PLAIN, '') : i))).map(([a]) => a);
}
