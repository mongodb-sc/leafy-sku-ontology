import { MERCHANT_MAP } from "./merchantsData.js";
import { TAXONOMY_VERSION } from "./taxonomyData.js";
import fs from "node:fs";

const UPDATED_AT = "2026-12-07T00:00:00Z";
const GENERATED_SKUS = JSON.parse(
  fs.readFileSync(new URL("./generatedSkus.json", import.meta.url), "utf8"),
);

function makeSku({
  merchantId,
  sourceSkuId,
  canonicalProductId = null,
  name,
  description,
  imageLinks,
  attributes = {},
  sourceMetadata = {},
  conceptIds = [],
  tagStatus = "accepted",
}) {
  const merchant = MERCHANT_MAP[merchantId];
  return {
    _id: `sku:${merchantId}:${sourceSkuId}`,
    merchantId,
    sourceSkuId,
    canonicalProductId,
    name,
    description,
    imageLinks,
    attributes,
    sourceMetadata: {
      merchantName: merchant.name,
      merchantType: merchant.merchantType,
      city: merchant.city,
      ...sourceMetadata,
    },
    conceptIds,
    tagStatus,
    taxonomyVersion: TAXONOMY_VERSION,
    updatedAt: UPDATED_AT,
  };
}

// Core authored proof fixtures from Spec Section 4
export const CORE_FIXTURES = [
  // 1. Same Heineken 330 mL bottle at 3 merchants
  makeSku({
    merchantId: "m01",
    sourceSkuId: "8842",
    canonicalProductId: "product:heineken-original-330ml-bottle",
    name: "HEINEKEN BTL",
    description: "Heineken Original lager, 330 mL glass bottle",
    imageLinks: ["/assets/heineken-bottle-demo.svg"],
    attributes: { brand: "Heineken", volumeMl: 330, packaging: "bottle", packCount: 1, abvPercent: 5.0, priceUsd: 8.5 },
    sourceMetadata: { posCategory: "BAR", menuSection: "Bottled Beer" },
    conceptIds: ["lager"],
  }),
  makeSku({
    merchantId: "m06",
    sourceSkuId: "HNK-330-BTL",
    canonicalProductId: "product:heineken-original-330ml-bottle",
    name: "Heineken Lager 330ml Glass Bottle",
    description: "Chilled single 330 mL imported Dutch pale lager bottle",
    imageLinks: ["/assets/heineken-bottle-demo.svg"],
    attributes: { brand: "Heineken", volumeMl: 330, packaging: "bottle", packCount: 1, abvPercent: 5.0, priceUsd: 3.75 },
    sourceMetadata: { posCategory: "COLD_CASE_A", shelfPlacement: "Beverage Cooler 2" },
    conceptIds: ["lager"],
  }),
  makeSku({
    merchantId: "m11",
    sourceSkuId: "BEV-409",
    canonicalProductId: "product:heineken-original-330ml-bottle",
    name: "Heineken Original Imported Bottle 330mL",
    description: "Single 330 mL green glass bottle of Heineken Original Pilsner Lager",
    imageLinks: ["/assets/heineken-bottle-demo.svg"],
    attributes: { brand: "Heineken", volumeMl: 330, packaging: "bottle", packCount: 1, abvPercent: 5.0, priceUsd: 3.49 },
    sourceMetadata: { posCategory: "IMPORT_SINGLES", aisle: "4B" },
    conceptIds: ["lager"],
  }),

  // 2. Heineken draft and Heineken 0.0 (unmerged; 0.0 excluded from Alcohol)
  makeSku({
    merchantId: "m03",
    sourceSkuId: "DRAFT-HNK-16",
    canonicalProductId: "product:heineken-original-draft-16oz",
    name: "Heineken Draft Pint 16 oz",
    description: "Freshly poured 16 oz draft pint of Heineken Original lager",
    imageLinks: ["/assets/heineken-draft-demo.svg"],
    attributes: { brand: "Heineken", volumeMl: 473, packaging: "draft", servingSize: "16 oz pint", abvPercent: 5.0, priceUsd: 9.0 },
    sourceMetadata: { posCategory: "TAP_LINES", tapNumber: 4 },
    conceptIds: ["lager"],
  }),
  makeSku({
    merchantId: "m06",
    sourceSkuId: "HNK-ZERO-330",
    canonicalProductId: "product:heineken-00-330ml-bottle",
    name: "Heineken 0.0 Alcohol-Free 330 mL",
    description: "Non-alcoholic brewed malt beverage, 0.0% ABV, 330 mL bottle",
    imageLinks: ["/assets/heineken-zero-demo.svg"],
    attributes: { brand: "Heineken", variant: "0.0", volumeMl: 330, packaging: "bottle", packCount: 1, abvPercent: 0.0, priceUsd: 3.5 },
    sourceMetadata: { posCategory: "COLD_CASE_B", shelfPlacement: "Zero-Proof Door" },
    conceptIds: ["non-alcoholic-beer"],
  }),
  makeSku({
    merchantId: "m11",
    sourceSkuId: "BEV-410",
    canonicalProductId: "product:heineken-00-330ml-bottle",
    name: "Heineken 0.0 Non-Alcoholic Malt Beverage 330mL",
    description: "Zero-proof 330 mL bottle brewed by Heineken without intoxicating alcohol",
    imageLinks: ["/assets/heineken-zero-demo.svg"],
    attributes: { brand: "Heineken", variant: "0.0", volumeMl: 330, packaging: "bottle", packCount: 1, abvPercent: 0.0, priceUsd: 3.29 },
    sourceMetadata: { posCategory: "NA_BEVERAGES", aisle: "5A" },
    conceptIds: ["non-alcoholic-beer"],
  }),

  // Direct Alcohol tag item (demonstrates self-inclusion when includeDescendants=false)
  makeSku({
    merchantId: "m03",
    sourceSkuId: "ALC-HOUSE-01",
    canonicalProductId: null,
    name: "Midtown House Spiced Aperitif",
    description: "House-blended botanical alcoholic aperitif served over ice",
    imageLinks: ["/assets/wine-red-demo.svg"],
    attributes: { servingSize: "5 oz", abvPercent: 14.0, priceUsd: 13.0 },
    sourceMetadata: { posCategory: "COCKTAILS" },
    conceptIds: ["alcohol"],
  }),

  // 3. Merlot & Cabernet Sauvignon (no word "alcohol" in title/description)
  makeSku({
    merchantId: "m10",
    sourceSkuId: "WINE-MER-750",
    canonicalProductId: "product:chateau-reserve-napa-merlot-750ml",
    name: "Château Reserve Napa Merlot 2021",
    description: "Velvety Napa Valley Merlot with black plum and cedar notes, 750 mL",
    imageLinks: ["/assets/wine-red-demo.svg"],
    attributes: { brand: "Château Reserve", varietal: "Merlot", vintage: 2021, volumeMl: 750, packaging: "bottle", priceUsd: 34.0 },
    sourceMetadata: { posCategory: "DOMESTIC_REDS", bin: "R-12" },
    conceptIds: ["merlot"],
  }),
  makeSku({
    merchantId: "m01",
    sourceSkuId: "WINE-104",
    canonicalProductId: null,
    name: "Columbia Valley Reserve Merlot (Glass)",
    description: "6 oz pour of Washington State Merlot with dark cherry finish",
    imageLinks: ["/assets/wine-red-demo.svg"],
    attributes: { varietal: "Merlot", servingSize: "6 oz glass", vintage: 2022, priceUsd: 15.0 },
    sourceMetadata: { posCategory: "WINE_BY_GLASS" },
    conceptIds: ["merlot"],
  }),
  makeSku({
    merchantId: "m10",
    sourceSkuId: "WINE-CAB-750",
    canonicalProductId: "product:oakridge-cabernet-2020-750ml",
    name: "Oakridge Estate Cabernet Sauvignon 2020",
    description: "Structured Sonoma Cabernet Sauvignon aged in French oak, 750 mL",
    imageLinks: ["/assets/wine-red-demo.svg"],
    attributes: { brand: "Oakridge Estate", varietal: "Cabernet Sauvignon", vintage: 2020, volumeMl: 750, packaging: "bottle", priceUsd: 42.0 },
    sourceMetadata: { posCategory: "DOMESTIC_REDS", bin: "R-04" },
    conceptIds: ["cabernet-sauvignon"],
  }),
  makeSku({
    merchantId: "m02",
    sourceSkuId: "WINE-209",
    canonicalProductId: null,
    name: "Sonoma Coast Cabernet Sauvignon",
    description: "6 oz dining pour of blackberry-forward Cabernet Sauvignon",
    imageLinks: ["/assets/wine-red-demo.svg"],
    attributes: { varietal: "Cabernet Sauvignon", servingSize: "6 oz glass", priceUsd: 17.0 },
    sourceMetadata: { posCategory: "DINING_WINE" },
    conceptIds: ["cabernet-sauvignon"],
  }),

  // 4. Grilled vs baked salmon dishes + depth-6 Wild-caught Atlantic salmon
  makeSku({
    merchantId: "m01",
    sourceSkuId: "SAL-GRL",
    canonicalProductId: null,
    name: "Char-Grilled Atlantic Salmon Fillet",
    description: "Wild salmon fillet grilled over hardwood with charred lemon and herbs",
    imageLinks: ["/assets/salmon-dish-demo.svg"],
    attributes: { preparation: "grilled", occasion: "dinner", protein: "salmon", servingSize: "8 oz", priceUsd: 29.0 },
    sourceMetadata: { posCategory: "ENTREES", kitchenStation: "Grill" },
    conceptIds: ["salmon"],
  }),
  makeSku({
    merchantId: "m04",
    sourceSkuId: "SAL-BAK",
    canonicalProductId: null,
    name: "Herb-Crusted Oven-Baked Salmon",
    description: "Tender salmon fillet baked with dill butter and toasted breadcrumbs",
    imageLinks: ["/assets/salmon-dish-demo.svg"],
    attributes: { preparation: "baked", occasion: "dinner", protein: "salmon", servingSize: "8 oz", priceUsd: 28.0 },
    sourceMetadata: { posCategory: "SEAFOOD_MAINS", kitchenStation: "Oven" },
    conceptIds: ["salmon"],
  }),
  makeSku({
    merchantId: "m04",
    sourceSkuId: "SAL-WILD-6",
    canonicalProductId: null,
    name: "Wild-Caught Atlantic Salmon Tasting Cut",
    description: "Depth-6 taxonomy fixture: wild-caught Atlantic salmon poached in olive oil",
    imageLinks: ["/assets/salmon-dish-demo.svg"],
    attributes: { preparation: "poached", occasion: "dinner", origin: "North Atlantic", priceUsd: 34.0 },
    sourceMetadata: { posCategory: "CHEF_TASTING" },
    conceptIds: ["king-atlantic-salmon"],
  }),

  // 5. Tuna SKUs (laterally related to salmon, must NOT match salmon query)
  makeSku({
    merchantId: "m04",
    sourceSkuId: "TUN-SEA",
    canonicalProductId: null,
    name: "Sesame-Seared Yellowfin Tuna",
    description: "Rare seared yellowfin tuna loin with ginger-soy reduction",
    imageLinks: ["/assets/tuna-dish-demo.svg"],
    attributes: { preparation: "seared", occasion: "dinner", protein: "tuna", priceUsd: 32.0 },
    sourceMetadata: { posCategory: "SEAFOOD_MAINS" },
    conceptIds: ["tuna"],
  }),
  makeSku({
    merchantId: "m01",
    sourceSkuId: "TUN-TAR",
    canonicalProductId: null,
    name: "Ahi Tuna Tartare",
    description: "Diced raw ahi tuna with avocado, scallion, and sesame crisps",
    imageLinks: ["/assets/tuna-dish-demo.svg"],
    attributes: { preparation: "raw", occasion: "dinner", protein: "tuna", priceUsd: 21.0 },
    sourceMetadata: { posCategory: "RAW_BAR" },
    conceptIds: ["tuna"],
  }),

  // 6. Untagged Mac and Cheese (Walkthrough Step 5)
  makeSku({
    merchantId: "m05",
    sourceSkuId: "MAC-01",
    canonicalProductId: null,
    name: "Truffle Baked Mac and Cheese",
    description: "Cavatappi pasta baked in aged cheddar and gruyere cheese sauce with black truffle",
    imageLinks: ["/assets/mac-and-cheese-demo.svg"],
    attributes: { preparation: "baked", occasion: "dinner", dietaryTags: ["vegetarian"], priceUsd: 19.0 },
    sourceMetadata: { posCategory: "COMFORT_PASTA" },
    conceptIds: [],
    tagStatus: "untagged",
  }),

  // 6b. Untagged Semantic-Match Pasta (autoEmbed $vectorSearch + $rankFusion demo — no "mac" or "cheese" in name)
  makeSku({
    merchantId: "m05",
    sourceSkuId: "CAV-01",
    canonicalProductId: null,
    name: "Baked Cavatappi in Cheddar Sauce",
    description: "Cavatappi in cheddar sauce with toasted breadcrumbs and black truffle",
    imageLinks: ["/assets/mac-and-cheese-demo.svg"],
    attributes: { preparation: "baked", occasion: "dinner", dietaryTags: ["vegetarian"], priceUsd: 19.0 },
    sourceMetadata: { posCategory: "COMFORT_PASTA" },
    conceptIds: [],
    tagStatus: "untagged",
  }),

  // 7. Untagged Malbec (Walkthrough Step 6 — suggest Red wine + queue missing concept Malbec)
  makeSku({
    merchantId: "m10",
    sourceSkuId: "WINE-MAL-750",
    canonicalProductId: "product:mendoza-reserve-malbec-750ml",
    name: "Mendoza Reserve Malbec 2022",
    description: "Full-bodied Argentine red wine varietal Malbec with blackberry notes, 750 mL bottle",
    imageLinks: ["/assets/wine-red-demo.svg"],
    attributes: { brand: "Andes Cellars", varietal: "Malbec", vintage: 2022, volumeMl: 750, packaging: "bottle", priceUsd: 24.0 },
    sourceMetadata: { posCategory: "IMPORT_REDS", bin: "R-19" },
    conceptIds: [],
    tagStatus: "untagged",
  }),

  // 8. Ambiguous "House special" (Walkthrough Step 6 — abstain)
  makeSku({
    merchantId: "m02",
    sourceSkuId: "HS-001",
    canonicalProductId: null,
    name: "Chef's House Special",
    description: "Ask server for tonight's featured market selection",
    imageLinks: ["/assets/house-special-demo.svg"],
    attributes: { occasion: "dinner", marketPrice: true, priceUsd: 26.0 },
    sourceMetadata: { posCategory: "DAILY_SPECIALS" },
    conceptIds: [],
    tagStatus: "untagged",
  }),

  // 9. Reused sourceSkuId "1001" across two merchants
  makeSku({
    merchantId: "m01",
    sourceSkuId: "1001",
    canonicalProductId: null,
    name: "Pan-Seared Sea Bass",
    description: "Crisp-skin sea bass over fennel puree and citrus beurre blanc",
    imageLinks: ["/assets/salmon-dish-demo.svg"],
    attributes: { preparation: "pan-seared", occasion: "dinner", protein: "sea bass", priceUsd: 33.0 },
    sourceMetadata: { posCategory: "ENTREES" },
    conceptIds: ["seafood"],
  }),
  makeSku({
    merchantId: "m06",
    sourceSkuId: "1001",
    canonicalProductId: "product:classic-cola-355ml-can",
    name: "Classic Craft Cola 355 mL Can",
    description: "Single 355 mL aluminum can of caramel-spiced craft cola soft drink",
    imageLinks: ["/assets/soda-cola-demo.svg"],
    attributes: { brand: "Metro Soda", variant: "regular", volumeMl: 355, packaging: "can", packCount: 1, priceUsd: 2.25 },
    sourceMetadata: { posCategory: "BEVERAGE_WALL" },
    conceptIds: ["cola"],
  }),

  // 10. Bodega & Convenience semantic examples
  makeSku({
    merchantId: "m06",
    sourceSkuId: "COLA-DIET-CAN",
    canonicalProductId: "product:diet-cola-355ml-can",
    name: "Zero-Sugar Diet Cola 355 mL Can",
    description: "Diet cola carbonated soft drink, 355 mL can",
    imageLinks: ["/assets/soda-cola-demo.svg"],
    attributes: { brand: "Metro Soda", variant: "diet", volumeMl: 355, packaging: "can", packCount: 1, priceUsd: 2.25 },
    sourceMetadata: { posCategory: "BEVERAGE_WALL" },
    conceptIds: ["cola"],
  }),
  makeSku({
    merchantId: "m07",
    sourceSkuId: "COLA-REG-6PK",
    canonicalProductId: "product:classic-cola-355ml-6pack",
    name: "Classic Craft Cola 6-Pack (6 x 355 mL)",
    description: "Six-pack carton of 355 mL classic cola cans",
    imageLinks: ["/assets/soda-cola-demo.svg"],
    attributes: { brand: "Metro Soda", variant: "regular", volumeMl: 355, packaging: "can", packCount: 6, priceUsd: 9.99 },
    sourceMetadata: { posCategory: "MULTIPACKS" },
    conceptIds: ["cola"],
  }),
  makeSku({
    merchantId: "m07",
    sourceSkuId: "CBL-USBC-1M",
    canonicalProductId: "product:voltlink-usbc-cable-1m",
    name: "VoltLink USB-C to USB-C Braided Cable 1m",
    description: "Bodega checkout impulse-rack 1m USB-C charging cable rated up to 60W",
    imageLinks: ["/assets/usbc-cable-demo.svg"],
    attributes: { brand: "VoltLink", connectorTypes: ["USB-C", "USB-C"], cableLengthMeters: 1.0, powerWatts: 60, dataStandard: "USB 2.0", priceUsd: 14.99 },
    sourceMetadata: { posCategory: "IMPULSE_COUNTER", shelfPlacement: "Register Rack" },
    conceptIds: ["charging-cables"],
  }),
  makeSku({
    merchantId: "m08",
    sourceSkuId: "CHP-SEA-50G",
    canonicalProductId: "product:harbor-kettle-sea-salt-50g",
    name: "Harbor Kettle Sea Salt Potato Chips 50g",
    description: "Crisp kettle-cooked potato chips lightly seasoned with sea salt",
    imageLinks: ["/assets/chips-demo.svg"],
    attributes: { brand: "Harbor Kettle", weightGrams: 50, flavor: "Sea Salt", priceUsd: 2.49 },
    sourceMetadata: { posCategory: "SNACK_AISLE" },
    conceptIds: ["potato-chips"],
  }),
  makeSku({
    merchantId: "m08",
    sourceSkuId: "BND-LUNCH-01",
    canonicalProductId: null,
    name: "Bodega Soda & Chips Combo Bundle",
    description: "Distinct merchant bundle pairing one 355 mL cola can and one 50g bag of potato chips",
    imageLinks: ["/assets/chips-demo.svg"],
    attributes: { isBundle: true, bundleComponents: ["sku:m06:1001", "sku:m08:CHP-SEA-50G"], priceUsd: 4.25 },
    sourceMetadata: { posCategory: "COMBO_DEALS" },
    conceptIds: ["soft-drink", "snack"],
  }),
  makeSku({
    merchantId: "m09",
    sourceSkuId: "HH-DISH-500",
    canonicalProductId: "product:clearfoam-dish-liquid-500ml",
    name: "ClearFoam Lemon Dishwashing Liquid 500 mL",
    description: "Concentrated liquid dishwashing soap for kitchen sink cleaning",
    imageLinks: ["/assets/household-soap-demo.svg"],
    attributes: { brand: "ClearFoam", volumeMl: 500, scent: "Lemon", priceUsd: 4.79 },
    sourceMetadata: { posCategory: "HOUSEHOLD_CARE" },
    conceptIds: ["dishwashing-liquid"],
  }),
  makeSku({
    merchantId: "m09",
    sourceSkuId: "BROKEN-IMG-01",
    canonicalProductId: null,
    name: "Artisanal Sea Salt Kettle Crisps (Missing Asset Test)",
    description: "Fixture SKU with deliberately broken image link to verify visible UI fallback",
    imageLinks: ["/assets/missing-demo-404.svg"],
    attributes: { weightGrams: 140, flavor: "Sea Salt", priceUsd: 3.99 },
    sourceMetadata: { posCategory: "SNACKS" },
    conceptIds: ["potato-chips"],
  }),

  // 11. Electronics semantic examples
  makeSku({
    merchantId: "m12",
    sourceSkuId: "WH-PRO-BLK",
    canonicalProductId: "product:soundpulse-pro-anc-black",
    name: "SoundPulse Pro ANC Wireless Headphones (Obsidian Black)",
    description: "Over-ear Bluetooth 5.3 active noise cancelling wireless headphones, new retail box",
    imageLinks: ["/assets/headphones-demo.svg"],
    attributes: { brand: "SoundPulse", model: "SP-PRO-900", color: "black", condition: "new", connectivity: ["Bluetooth 5.3", "USB-C"], wireless: true, priceUsd: 249.0 },
    sourceMetadata: { posCategory: "PERSONAL_AUDIO", warrantyMonths: 24 },
    conceptIds: ["wireless-headphones"],
  }),
  makeSku({
    merchantId: "m13",
    sourceSkuId: "AUDIO-900-BLK",
    canonicalProductId: "product:soundpulse-pro-anc-black",
    name: "SoundPulse SP-PRO-900 Bluetooth Over-Ear Headphones - Black",
    description: "Factory-sealed SoundPulse SP-PRO-900 wireless ANC headphones in black",
    imageLinks: ["/assets/headphones-demo.svg"],
    attributes: { brand: "SoundPulse", model: "SP-PRO-900", color: "black", condition: "new", connectivity: ["Bluetooth 5.3", "USB-C"], wireless: true, priceUsd: 239.0 },
    sourceMetadata: { posCategory: "HEADPHONES", warrantyMonths: 24 },
    conceptIds: ["wireless-headphones"],
  }),
  makeSku({
    merchantId: "m14",
    sourceSkuId: "WH-PRO-BLK-REFURB",
    canonicalProductId: null,
    name: "SoundPulse Pro ANC Wireless Headphones - Certified Refurbished",
    description: "Seller-refurbished SoundPulse SP-PRO-900 wireless headphones with 90-day store warranty",
    imageLinks: ["/assets/headphones-demo.svg"],
    attributes: { brand: "SoundPulse", model: "SP-PRO-900", color: "black", condition: "refurbished", connectivity: ["Bluetooth 5.3"], wireless: true, priceUsd: 169.0 },
    sourceMetadata: { posCategory: "OPEN_BOX_REFURB", warrantyMonths: 3 },
    conceptIds: ["wireless-headphones"],
  }),
  makeSku({
    merchantId: "m12",
    sourceSkuId: "CHG-GAN-65W",
    canonicalProductId: "product:voltlink-gan-65w-wall-charger",
    name: "VoltLink 65W Dual-Port GaN USB-C Wall Charger",
    description: "Compact AC wall charger supporting USB-PD 65W output",
    imageLinks: ["/assets/wall-charger-demo.svg"],
    attributes: { brand: "VoltLink", model: "VL-GAN65", powerWatts: 65, ports: ["USB-C", "USB-A"], compatibleDeviceIds: ["product:soundpulse-pro-anc-black"], priceUsd: 39.0 },
    sourceMetadata: { posCategory: "POWER_ACCESSORIES" },
    conceptIds: ["wall-chargers"],
  }),
  makeSku({
    merchantId: "m13",
    sourceSkuId: "ADAPT-UNIV",
    canonicalProductId: null,
    name: "Universal Travel Power Adapter",
    description: "Multi-region travel plug adapter; manufacturer wattage and device compatibility omitted",
    imageLinks: ["/assets/wall-charger-demo.svg"],
    attributes: { specificationsMissing: true, priceUsd: 18.0 },
    sourceMetadata: { posCategory: "TRAVEL_GEAR" },
    conceptIds: ["accessories"],
  }),
  makeSku({
    merchantId: "m14",
    sourceSkuId: "WATCH-S9-45-SLV",
    canonicalProductId: "product:pulsewear-s9-45mm-silver",
    name: "PulseWear S9 Smartwatch 45mm Silver (GPS, 64GB)",
    description: "AMOLED smartwatch with heart-rate telemetry, GPS, and 64GB onboard storage",
    imageLinks: ["/assets/smartwatch-demo.svg"],
    attributes: { brand: "PulseWear", model: "PW-S9", color: "silver", storageGb: 64, condition: "new", priceUsd: 329.0 },
    sourceMetadata: { posCategory: "WEARABLES" },
    conceptIds: ["smartwatches"],
  }),

  // 12. Experiences: Theater, Comedy, Live Music
  makeSku({
    merchantId: "m15",
    sourceSkuId: "EXP-BWAY-MUS-01",
    canonicalProductId: null,
    name: "City Lights: The New Musical (Broadway Orchestra)",
    description: "Evening Broadway musical performance with live pit orchestra, Orchestra Row G",
    imageLinks: ["/assets/theater-ticket-demo.svg"],
    attributes: {
      theaterCircuit: "broadway",
      genres: ["musical comedy"],
      productionId: "prod:city-lights",
      performanceId: "perf:city-lights-2026-12-18-2000",
      venueId: "venue:majestic-midtown",
      startsAt: "2026-12-18T20:00:00-05:00",
      timezone: "America/New_York",
      city: "New York",
      seatSection: "orchestra",
      admissionType: "reserved",
      ticketCount: 1,
      priceUsd: 185.0,
    },
    sourceMetadata: { posCategory: "BROADWAY_SHOWS" },
    conceptIds: ["musical"],
  }),
  makeSku({
    merchantId: "m15",
    sourceSkuId: "EXP-BWAY-PLY-01",
    canonicalProductId: null,
    name: "The Glass Harbor (Broadway Dramatic Play)",
    description: "Two-act dramatic stage play on Broadway, Mezzanine seating",
    imageLinks: ["/assets/theater-ticket-demo.svg"],
    attributes: {
      theaterCircuit: "broadway",
      genres: ["drama"],
      productionId: "prod:glass-harbor",
      performanceId: "perf:glass-harbor-2026-12-19-1400",
      venueId: "venue:booth-theater",
      startsAt: "2026-12-19T14:00:00-05:00",
      timezone: "America/New_York",
      city: "New York",
      seatSection: "mezzanine",
      admissionType: "reserved",
      ticketCount: 1,
      priceUsd: 135.0,
    },
    sourceMetadata: { posCategory: "BROADWAY_SHOWS" },
    conceptIds: ["play"],
  }),
  makeSku({
    merchantId: "m15",
    sourceSkuId: "EXP-OFFB-COM-01",
    canonicalProductId: null,
    name: "Sublet on 4th Street (Off-Broadway Comedy Play)",
    description: "Scripted three-character comedy play at an Off-Broadway stage",
    imageLinks: ["/assets/theater-ticket-demo.svg"],
    attributes: {
      theaterCircuit: "off-broadway",
      genres: ["comedy"],
      productionId: "prod:sublet-4th",
      performanceId: "perf:sublet-4th-2026-12-20-1930",
      venueId: "venue:village-playhouse",
      startsAt: "2026-12-20T19:30:00-05:00",
      timezone: "America/New_York",
      city: "New York",
      seatSection: "general",
      admissionType: "reserved",
      ticketCount: 1,
      priceUsd: 79.0,
    },
    sourceMetadata: { posCategory: "OFF_BROADWAY" },
    conceptIds: ["play"],
  }),
  makeSku({
    merchantId: "m16",
    sourceSkuId: "EXP-STND-01",
    canonicalProductId: null,
    name: "Late Night Showcase: Stand-Up Comedy Club Pass",
    description: "90-minute live stand-up comedy lineup at Greenwich Underground",
    imageLinks: ["/assets/theater-ticket-demo.svg"],
    attributes: {
      theaterCircuit: "unknown",
      genres: ["comedy"],
      eventSeriesId: "series:late-night-standup",
      performanceId: "perf:standup-2026-12-18-2200",
      venueId: "venue:greenwich-underground",
      startsAt: "2026-12-18T22:00:00-05:00",
      timezone: "America/New_York",
      city: "New York",
      admissionType: "general_admission",
      ticketCount: 1,
      priceUsd: 35.0,
    },
    sourceMetadata: { posCategory: "COMEDY_CLUB" },
    conceptIds: ["stand-up-comedy"],
  }),
  makeSku({
    merchantId: "m16",
    sourceSkuId: "EXP-JAZZ-01",
    canonicalProductId: null,
    name: "Midnight Quartet: Live Jazz Session",
    description: "Live acoustic jazz quartet set with upright bass and tenor sax",
    imageLinks: ["/assets/live-music-demo.svg"],
    attributes: {
      genres: ["jazz"],
      eventSeriesId: "series:midnight-quartet",
      performanceId: "perf:jazz-2026-12-19-2100",
      venueId: "venue:blue-note-ny",
      startsAt: "2026-12-19T21:00:00-05:00",
      timezone: "America/New_York",
      city: "New York",
      admissionType: "table_seating",
      ticketCount: 1,
      priceUsd: 55.0,
    },
    sourceMetadata: { posCategory: "LIVE_JAZZ" },
    conceptIds: ["jazz"],
  }),
  makeSku({
    merchantId: "m16",
    sourceSkuId: "EXP-BEBOP-01",
    canonicalProductId: null,
    name: "52nd Street Tribute: High-Tempo Bebop Quintet",
    description: "Live bebop jazz quintet performing classic Bird & Dizzy arrangements",
    imageLinks: ["/assets/live-music-demo.svg"],
    attributes: {
      genres: ["jazz", "bebop"],
      eventSeriesId: "series:bebop-tribute",
      performanceId: "perf:bebop-2026-12-20-2000",
      venueId: "venue:blue-note-ny",
      startsAt: "2026-12-20T20:00:00-05:00",
      timezone: "America/New_York",
      city: "New York",
      admissionType: "bar_seating",
      ticketCount: 1,
      priceUsd: 48.0,
    },
    sourceMetadata: { posCategory: "LIVE_JAZZ" },
    conceptIds: ["bebop"],
  }),
  makeSku({
    merchantId: "m16",
    sourceSkuId: "EXP-BLUES-01",
    canonicalProductId: null,
    name: "Delta & Chicago Electric Blues Night",
    description: "Live electric blues band performance (laterally related to jazz, must stay excluded from jazz queries)",
    imageLinks: ["/assets/live-music-demo.svg"],
    attributes: {
      genres: ["blues"],
      eventSeriesId: "series:electric-blues",
      performanceId: "perf:blues-2026-12-21-2030",
      venueId: "venue:blue-note-ny",
      startsAt: "2026-12-21T20:30:00-05:00",
      timezone: "America/New_York",
      city: "New York",
      admissionType: "general_admission",
      ticketCount: 1,
      priceUsd: 42.0,
    },
    sourceMetadata: { posCategory: "LIVE_BLUES" },
    conceptIds: ["blues"],
  }),
];

// Deterministic catalog templates per merchant vertical to fill up to exactly 20 SKUs per merchant (16 * 20 = 320 total)
const VERTICAL_TEMPLATES = {
  restaurant: [
    { code: "PASTA-01", name: "Four-Cheese Rigatoni Bake", desc: "Baked rigatoni pasta with parmesan cream", img: "/assets/mac-and-cheese-demo.svg", conceptIds: ["pasta"], attrs: { preparation: "baked", occasion: "dinner", priceUsd: 22 } },
    { code: "SAL-PAN", name: "Pan-Roasted Salmon Medallions", desc: "Pan-roasted salmon with capers and spinach", img: "/assets/salmon-dish-demo.svg", conceptIds: ["atlantic-salmon"], attrs: { preparation: "pan-roasted", occasion: "dinner", priceUsd: 30 } },
    { code: "TUN-GRL", name: "Grilled Peppercorn Tuna Steak", desc: "Char-grilled yellowfin tuna steak", img: "/assets/tuna-dish-demo.svg", conceptIds: ["tuna"], attrs: { preparation: "grilled", occasion: "dinner", priceUsd: 31 } },
    { code: "BEER-PALE", name: "Craft Amber Draft Beer 16 oz", desc: "Local brewery amber beer poured fresh on tap", img: "/assets/heineken-draft-demo.svg", conceptIds: ["beer"], attrs: { packaging: "draft", volumeMl: 473, priceUsd: 8.5 } },
    { code: "COLA-GLASS", name: "Craft Cane Cola Glass Bottle 355 mL", desc: "Chilled glass bottle of cane-sugar cola", img: "/assets/soda-cola-demo.svg", conceptIds: ["cola"], attrs: { packaging: "bottle", volumeMl: 355, priceUsd: 4.5 } },
    { code: "NA-BEER-CAN", name: "Athletic Hoppy Zero-Proof Brew 355 mL", desc: "Non-alcoholic craft brew 0.4% ABV", img: "/assets/heineken-zero-demo.svg", conceptIds: ["non-alcoholic-beer"], attrs: { packaging: "can", volumeMl: 355, abvPercent: 0.4, priceUsd: 6.5 } },
    { code: "MAC-TRUF", name: "Skillet Cheddar Mac and Cheese", desc: "Creamy elbow macaroni with sharp white cheddar", img: "/assets/mac-and-cheese-demo.svg", conceptIds: ["mac-and-cheese"], attrs: { preparation: "baked", occasion: "dinner", priceUsd: 17 } },
    { code: "WINE-HOUSE", name: "Sommelier Selection Red Blend (Glass)", desc: "6 oz pour of dry oak-aged red wine", img: "/assets/wine-red-demo.svg", conceptIds: ["red-wine"], attrs: { servingSize: "6 oz glass", priceUsd: 16 } },
    { code: "SODA-GING", name: "Spicy Ginger Beer Soft Drink 330 mL", desc: "Non-alcoholic sparkling ginger soft drink", img: "/assets/soda-cola-demo.svg", conceptIds: ["soft-drink"], attrs: { packaging: "bottle", volumeMl: 330, priceUsd: 5.0 } },
    { code: "ENT-PLATE", name: "Herb Roasted Half Chicken Plate", desc: "Dinner entrée served with roasted root vegetables", img: "/assets/house-special-demo.svg", conceptIds: ["entree"], attrs: { preparation: "roasted", occasion: "dinner", priceUsd: 26 } },
    { code: "SEA-SCALLOP", name: "Seared Sea Scallops", desc: "Pan-seared diver scallops with cauliflower puree", img: "/assets/tuna-dish-demo.svg", conceptIds: ["seafood"], attrs: { preparation: "seared", occasion: "dinner", priceUsd: 34 } },
    { code: "CHP-SIDE", name: "House Rosemary Potato Chips", desc: "Crispy house-fried potato chips side order", img: "/assets/chips-demo.svg", conceptIds: ["potato-chips"], attrs: { preparation: "fried", occasion: "snack", priceUsd: 7.0 } },
    { code: "LAG-BOT", name: "Imported Pilsner Lager 330 mL", desc: "Crisp European-style pilsner lager bottle", img: "/assets/heineken-bottle-demo.svg", conceptIds: ["lager"], attrs: { packaging: "bottle", volumeMl: 330, priceUsd: 8.0 } },
    { code: "WINE-MER-GL", name: "Estate Merlot Pour 6 oz", desc: "Smooth Washington Merlot by the glass", img: "/assets/wine-red-demo.svg", conceptIds: ["merlot"], attrs: { servingSize: "6 oz glass", priceUsd: 15.5 } },
    { code: "WINE-CAB-GL", name: "Reserve Cabernet Sauvignon Pour 6 oz", desc: "Bold Cabernet Sauvignon by the glass", img: "/assets/wine-red-demo.svg", conceptIds: ["cabernet-sauvignon"], attrs: { servingSize: "6 oz glass", priceUsd: 18.0 } },
    { code: "BEV-SPARK", name: "Mountain Spring Sparkling Water 500 mL", desc: "Chilled sparkling mineral water", img: "/assets/heineken-zero-demo.svg", conceptIds: ["non-alcoholic-beverage"], attrs: { packaging: "bottle", volumeMl: 500, priceUsd: 5.5 } },
    { code: "FISH-MACK", name: "Grilled Spanish Mackerel", desc: "Omega-rich fatty fish fillet with salsa verde", img: "/assets/salmon-dish-demo.svg", conceptIds: ["fatty-fish"], attrs: { preparation: "grilled", occasion: "dinner", priceUsd: 27 } },
    { code: "SNK-NUTS", name: "Spiced Bar Snack Mix", desc: "Savory roasted snack mix", img: "/assets/chips-demo.svg", conceptIds: ["snack"], attrs: { occasion: "snack", priceUsd: 6.0 } },
  ],
  bodega: [
    { code: "COLA-BTL-500", name: "Classic Cola PET Bottle 500 mL", desc: "Single 500 mL cold-case plastic bottle of classic cola", img: "/assets/soda-cola-demo.svg", conceptIds: ["cola"], attrs: { variant: "regular", volumeMl: 500, packaging: "bottle", packCount: 1, priceUsd: 2.75 } },
    { code: "COLA-ZERO-500", name: "Zero-Calorie Cola Bottle 500 mL", desc: "Zero-sugar cola soft drink 500 mL bottle", img: "/assets/soda-cola-demo.svg", conceptIds: ["cola"], attrs: { variant: "zero-sugar", volumeMl: 500, packaging: "bottle", packCount: 1, priceUsd: 2.75 } },
    { code: "SODA-LL-355", name: "Citrus Lemon-Lime Soda 355 mL", desc: "Crisp caffeine-free lemon-lime soft drink", img: "/assets/soda-cola-demo.svg", conceptIds: ["soft-drink"], attrs: { volumeMl: 355, packaging: "can", packCount: 1, priceUsd: 1.99 } },
    { code: "CHP-BBQ-50", name: "Smoky BBQ Potato Chips 50g", desc: "Single-serve bag of BBQ potato chips", img: "/assets/chips-demo.svg", conceptIds: ["potato-chips"], attrs: { weightGrams: 50, flavor: "BBQ", priceUsd: 2.29 } },
    { code: "CHP-TORT-150", name: "Stone-Ground Corn Tortilla Chips 150g", desc: "Crispy salted corn tortilla chips", img: "/assets/chips-demo.svg", conceptIds: ["chips"], attrs: { weightGrams: 150, priceUsd: 4.29 } },
    { code: "SNK-PRETZ", name: "Salted Mini Pretzel Twists 120g", desc: "Crunchy baked pretzel snack bag", img: "/assets/chips-demo.svg", conceptIds: ["snack"], attrs: { weightGrams: 120, priceUsd: 3.49 } },
    { code: "DISH-SOAP-380", name: "Fresh Citrus Dishwashing Liquid 380 mL", desc: "Grease-cutting liquid dish soap bottle", img: "/assets/household-soap-demo.svg", conceptIds: ["dishwashing-liquid"], attrs: { volumeMl: 380, priceUsd: 3.99 } },
    { code: "CLN-SPRAY", name: "All-Purpose Kitchen Surface Cleaner 750 mL", desc: "Spray bottle household cleaning solution", img: "/assets/household-soap-demo.svg", conceptIds: ["cleaning-supplies"], attrs: { volumeMl: 750, priceUsd: 5.49 } },
    { code: "CBL-LTG-1M", name: "QuickCharge Braided Phone Cable 1m", desc: "1m phone charging cable displayed near snacks", img: "/assets/usbc-cable-demo.svg", conceptIds: ["charging-cables"], attrs: { cableLengthMeters: 1.0, connectorTypes: ["USB-A", "USB-C"], priceUsd: 12.99 } },
    { code: "CHG-20W-CUBE", name: "Compact 20W USB-C Wall Plug", desc: "Pocket-sized AC wall charger near bodega register", img: "/assets/wall-charger-demo.svg", conceptIds: ["wall-chargers"], attrs: { powerWatts: 20, ports: ["USB-C"], priceUsd: 15.99 } },
    { code: "BEER-PIL-6PK", name: "Neighborhood Crisp Lager 6-Pack 355 mL", desc: "Six 355 mL cans of pale lager", img: "/assets/heineken-bottle-demo.svg", conceptIds: ["lager"], attrs: { volumeMl: 355, packaging: "can", packCount: 6, priceUsd: 11.99 } },
    { code: "NA-BEER-6PK", name: "Zero-Proof Pilsner 6-Pack 355 mL", desc: "Non-alcoholic malt beverage 6-pack", img: "/assets/heineken-zero-demo.svg", conceptIds: ["non-alcoholic-beer"], attrs: { volumeMl: 355, packaging: "can", packCount: 6, abvPercent: 0.0, priceUsd: 11.49 } },
    { code: "MAC-CUP", name: "Microwaveable Cheddar Mac & Cheese Cup", desc: "Single-serve shelf-stable mac and cheese cup", img: "/assets/mac-and-cheese-demo.svg", conceptIds: ["mac-and-cheese"], attrs: { packaging: "cup", priceUsd: 2.99 } },
    { code: "BEV-ICEDTEA", name: "Unsweetened Black Iced Tea 473 mL", desc: "Ready-to-drink bottled iced tea", img: "/assets/heineken-zero-demo.svg", conceptIds: ["non-alcoholic-beverage"], attrs: { volumeMl: 473, packaging: "bottle", priceUsd: 2.89 } },
    { code: "EAR-WIRED", name: "Basic 3.5mm Wired Earphones", desc: "Budget in-ear headphones at convenience counter", img: "/assets/headphones-demo.svg", conceptIds: ["headphones"], attrs: { connectivity: ["3.5mm"], wireless: false, priceUsd: 11.99 } },
    { code: "FOOD-SAND", name: "Deli Turkey & Swiss Club Sandwich", desc: "Grab-and-go wrapped sandwich from deli counter", img: "/assets/house-special-demo.svg", conceptIds: ["food"], attrs: { packaging: "wrapped", priceUsd: 8.99 } },
  ],
  wine_beverage: [
    { code: "MER-RES-750", name: "Left Bank Estate Merlot 2020 (750 mL)", desc: "Medium-bodied Bordeaux Merlot bottled at estate", img: "/assets/wine-red-demo.svg", conceptIds: ["merlot"], attrs: { varietal: "Merlot", volumeMl: 750, vintage: 2020, priceUsd: 29.0 } },
    { code: "CAB-RES-750", name: "Rutherford Bench Cabernet Sauvignon 2019", desc: "Single-vineyard Napa Cabernet Sauvignon", img: "/assets/wine-red-demo.svg", conceptIds: ["cabernet-sauvignon"], attrs: { varietal: "Cabernet Sauvignon", volumeMl: 750, vintage: 2019, priceUsd: 54.0 } },
    { code: "RED-BLD-750", name: "Coastal GSM Red Wine Blend 750 mL", desc: "Dry Grenache-Syrah-Mourvedre red wine", img: "/assets/wine-red-demo.svg", conceptIds: ["red-wine"], attrs: { volumeMl: 750, priceUsd: 22.0 } },
    { code: "WINE-CHARD", name: "Sonoma Unoaked Chardonnay 750 mL", desc: "Crisp white wine fermented in stainless steel", img: "/assets/wine-red-demo.svg", conceptIds: ["wine"], attrs: { varietal: "Chardonnay", volumeMl: 750, priceUsd: 21.0 } },
    { code: "LAG-HELLES", name: "Bavarian Helles Lager 500 mL Can", desc: "Imported golden Munich Helles lager", img: "/assets/heineken-bottle-demo.svg", conceptIds: ["lager"], attrs: { volumeMl: 500, packaging: "can", priceUsd: 4.5 } },
    { code: "BEER-IPA", name: "Hazy Citra Pale Ale 473 mL", desc: "Hop-forward craft ale 4-pack single", img: "/assets/heineken-draft-demo.svg", conceptIds: ["beer"], attrs: { volumeMl: 473, packaging: "can", priceUsd: 5.25 } },
    { code: "NA-HOP-355", name: "Botanical Non-Alcoholic Hop Water 355 mL", desc: "Zero-alcohol hopped sparkling brew", img: "/assets/heineken-zero-demo.svg", conceptIds: ["non-alcoholic-beer"], attrs: { volumeMl: 355, abvPercent: 0.0, priceUsd: 2.99 } },
    { code: "COLA-BOT-355", name: "Small-Batch Kola Nut Soda 355 mL", desc: "Artisanal glass-bottle cola soft drink", img: "/assets/soda-cola-demo.svg", conceptIds: ["cola"], attrs: { volumeMl: 355, packaging: "bottle", priceUsd: 3.25 } },
    { code: "SODA-TONIC", name: "Quinine Indian Tonic Water 4-Pack", desc: "Carbonated mixer soft drink", img: "/assets/soda-cola-demo.svg", conceptIds: ["soft-drink"], attrs: { volumeMl: 200, packCount: 4, priceUsd: 7.5 } },
    { code: "CHP-TRUF", name: "Olive Oil & Sea Salt Kettle Chips 140g", desc: "Wine-shop gourmet potato chips", img: "/assets/chips-demo.svg", conceptIds: ["potato-chips"], attrs: { weightGrams: 140, priceUsd: 5.5 } },
    { code: "SNK-CRISP", name: "Rosemary Sea Salt Flatbread Crackers", desc: "Artisanal tasting room snack crackers", img: "/assets/chips-demo.svg", conceptIds: ["snack"], attrs: { weightGrams: 125, priceUsd: 6.0 } },
    { code: "BEV-KOMBUCHA", name: "Ginger Hibiscus Sparkling Tonic 355 mL", desc: "Alcohol-free craft botanical beverage", img: "/assets/heineken-zero-demo.svg", conceptIds: ["non-alcoholic-beverage"], attrs: { volumeMl: 355, priceUsd: 4.25 } },
  ],
  electronics: [
    { code: "WH-ANC-SLV", name: "SoundPulse Pro ANC Wireless Headphones (Silver)", desc: "Silver edition wireless Bluetooth ANC over-ear headphones", img: "/assets/headphones-demo.svg", conceptIds: ["wireless-headphones"], attrs: { brand: "SoundPulse", model: "SP-PRO-900", color: "silver", condition: "new", wireless: true, priceUsd: 249.0 } },
    { code: "WH-STUDIO-WIRE", name: "StudioRef 7506 Wired Monitor Headphones", desc: "Closed-back wired studio monitoring headphones (3.5mm + 1/4\")", img: "/assets/headphones-demo.svg", conceptIds: ["headphones"], attrs: { brand: "StudioRef", model: "SR-7506", condition: "new", wireless: false, priceUsd: 119.0 } },
    { code: "AUD-DAC-AMP", name: "Desktop USB-C Headphone DAC/Amplifier", desc: "Hi-res personal audio DAC unit", img: "/assets/headphones-demo.svg", conceptIds: ["audio"], attrs: { brand: "StudioRef", condition: "new", priceUsd: 149.0 } },
    { code: "CBL-TB4-2M", name: "ProLink USB-C 240W Braided Cable (2m)", desc: "2-meter USB-C cable rated for 240W USB-PD and 40Gbps data", img: "/assets/usbc-cable-demo.svg", conceptIds: ["charging-cables"], attrs: { connectorTypes: ["USB-C", "USB-C"], cableLengthMeters: 2.0, powerWatts: 240, dataStandard: "USB4", priceUsd: 29.0 } },
    { code: "CBL-HDMI-2M", name: "UltraHD HDMI 2.1 Display Cable 2m", desc: "High-speed 8K HDMI video/audio cord", img: "/assets/usbc-cable-demo.svg", conceptIds: ["cables"], attrs: { connectorTypes: ["HDMI", "HDMI"], cableLengthMeters: 2.0, priceUsd: 21.0 } },
    { code: "CHG-GAN-100W", name: "AeroCharge 100W 3-Port GaN Wall Charger", desc: "High-output AC wall charger with foldable prongs", img: "/assets/wall-charger-demo.svg", conceptIds: ["wall-chargers"], attrs: { powerWatts: 100, ports: ["USB-C", "USB-C", "USB-A"], priceUsd: 59.0 } },
    { code: "CHG-MAG-PAD", name: "Qi2 Magnetic Desk Charging Pad 15W", desc: "Wireless inductive desktop charger pad", img: "/assets/wall-charger-demo.svg", conceptIds: ["chargers"], attrs: { powerWatts: 15, wireless: true, priceUsd: 35.0 } },
    { code: "WATCH-S9-41-BLK", name: "PulseWear S9 Smartwatch 41mm Midnight (32GB)", desc: "Compact 41mm smartwatch with 32GB storage", img: "/assets/smartwatch-demo.svg", conceptIds: ["smartwatches"], attrs: { brand: "PulseWear", model: "PW-S9", color: "midnight", storageGb: 32, condition: "new", priceUsd: 299.0 } },
    { code: "WEAR-BAND-01", name: "Screenless Fitness Telemetry Wristband", desc: "Lightweight wearable sleep & recovery tracker", img: "/assets/smartwatch-demo.svg", conceptIds: ["wearables"], attrs: { condition: "new", priceUsd: 179.0 } },
    { code: "ACC-STAND-ALU", name: "Anodized Aluminum Headphone Desk Stand", desc: "Minimal desk stand for over-ear headphones", img: "/assets/wall-charger-demo.svg", conceptIds: ["accessories"], attrs: { material: "aluminum", priceUsd: 32.0 } },
    { code: "SNK-TECH-BAR", name: "Dark Chocolate Espresso Energy Bar", desc: "Checkout-lane snack sold at electronics counter", img: "/assets/chips-demo.svg", conceptIds: ["snack"], attrs: { weightGrams: 45, priceUsd: 3.5 } },
    { code: "COLA-MINI-222", name: "Cold-Case Mini Cola Can 222 mL", desc: "Beverage cooler mini cola can at electronics store", img: "/assets/soda-cola-demo.svg", conceptIds: ["cola"], attrs: { volumeMl: 222, packaging: "can", priceUsd: 1.75 } },
  ],
  experiences: [
    { code: "MUS-MAT-01", name: "Harbor Avenue: The Musical (Sunday Matinee)", desc: "Broadway musical matinee performance, Balcony seating", img: "/assets/theater-ticket-demo.svg", conceptIds: ["musical"], attrs: { theaterCircuit: "broadway", genres: ["musical comedy"], seatSection: "balcony", city: "New York", priceUsd: 129.0 } },
    { code: "PLY-OFFB-DR", name: "Winter Letters (Off-Broadway Drama Play)", desc: "Intimate dramatic stage play Off-Broadway", img: "/assets/theater-ticket-demo.svg", conceptIds: ["play"], attrs: { theaterCircuit: "off-broadway", genres: ["drama"], seatSection: "orchestra", city: "New York", priceUsd: 89.0 } },
    { code: "IMP-FRI-01", name: "Spontaneous Combustion: Friday Improv Comedy", desc: "Unscripted 5-person improv comedy night", img: "/assets/theater-ticket-demo.svg", conceptIds: ["improv-comedy"], attrs: { theaterCircuit: "off-off-broadway", genres: ["comedy"], city: "New York", priceUsd: 28.0 } },
    { code: "STND-SAT-01", name: "Headliner Stand-Up Comedy Two-Show Pass", desc: "Saturday evening stand-up comedy showcase", img: "/assets/theater-ticket-demo.svg", conceptIds: ["stand-up-comedy"], attrs: { theaterCircuit: "unknown", genres: ["comedy"], city: "New York", priceUsd: 45.0 } },
    { code: "COM-FEST-01", name: "Downtown Comedy Weekend Festival Badge", desc: "Multi-stage live comedy showcase admission", img: "/assets/theater-ticket-demo.svg", conceptIds: ["comedy"], attrs: { genres: ["comedy"], city: "New York", priceUsd: 95.0 } },
    { code: "ROCK-IND-01", name: "Velvet Static: Indie Rock Club Tour", desc: "Live indie rock band concert with two opening acts", img: "/assets/live-music-demo.svg", conceptIds: ["indie-rock"], attrs: { genres: ["indie rock"], admissionType: "general_admission", city: "New York", priceUsd: 38.0 } },
    { code: "ROCK-ARENA", name: "Classic Arena Rock Live Tour", desc: "Live rock concert general admission floor ticket", img: "/assets/live-music-demo.svg", conceptIds: ["rock"], attrs: { genres: ["rock"], admissionType: "general_admission", city: "New York", priceUsd: 85.0 } },
    { code: "CLAS-SYMP", name: "Winter Symphony Chamber Orchestra Evening", desc: "Live classical chamber orchestra performing Mozart & Mahler", img: "/assets/live-music-demo.svg", conceptIds: ["classical"], attrs: { genres: ["classical"], seatSection: "tier-1", city: "New York", priceUsd: 110.0 } },
    { code: "HIP-LIVE-01", name: "Brooklyn Lyricists Live Hip-Hop Cypher", desc: "Live hip-hop concert with full live backing band", img: "/assets/live-music-demo.svg", conceptIds: ["hip-hop"], attrs: { genres: ["hip-hop"], admissionType: "general_admission", city: "Brooklyn", priceUsd: 46.0 } },
    { code: "JAZZ-BRUNCH", name: "Sunday Acoustic Jazz Brunch Table", desc: "Live jazz trio performance with reserved dining table", img: "/assets/live-music-demo.svg", conceptIds: ["jazz"], attrs: { genres: ["jazz"], admissionType: "table_seating", city: "New York", priceUsd: 65.0 } },
    { code: "BEBOP-LATE", name: "Late-Set Hard Bop & Bebop Sextet", desc: "Late evening live bebop jazz set", img: "/assets/live-music-demo.svg", conceptIds: ["bebop"], attrs: { genres: ["jazz", "bebop"], admissionType: "general_admission", city: "New York", priceUsd: 44.0 } },
    { code: "BLUES-ACOU", name: "Piedmont Acoustic Blues Evening", desc: "Live acoustic blues solo & duo showcase", img: "/assets/live-music-demo.svg", conceptIds: ["blues"], attrs: { genres: ["blues"], admissionType: "table_seating", city: "New York", priceUsd: 40.0 } },
    { code: "THEA-STAGE", name: "Black Box Experimental Stage Pass", desc: "Flex pass for downtown theatrical productions", img: "/assets/theater-ticket-demo.svg", conceptIds: ["theater"], attrs: { theaterCircuit: "off-off-broadway", city: "New York", priceUsd: 52.0 } },
    { code: "PERF-GALA", name: "Annual Performing Arts Gala Night", desc: "Multi-discipline stage arts gala event", img: "/assets/theater-ticket-demo.svg", conceptIds: ["performing-arts"], attrs: { city: "New York", priceUsd: 150.0 } },
  ],
};

function getVerticalKey(merchantType) {
  if (merchantType === "restaurant" || merchantType === "restaurant_bar") return "restaurant";
  if (merchantType === "bodega" || merchantType === "convenience_store") return "bodega";
  if (merchantType === "wine_shop" || merchantType === "beverage_retailer") return "wine_beverage";
  if (merchantType === "electronics_store") return "electronics";
  return "experiences";
}

function slugifyCanonical(text) {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function buildAllSeedSkus() {
  let extraUntaggedCount = 0;
  const assignCanonical = (s) => {
    if (s.tagStatus !== "accepted") return s;
    if (s.canonicalProductId) return s;
    return { ...s, canonicalProductId: `product:${slugifyCanonical(s.name)}` };
  };

  if (GENERATED_SKUS.length > 0) {
    const protectedConcepts = new Set(["alcohol", "beer", "wine", "red-wine", "salmon", "tuna"]);
    const generated = GENERATED_SKUS.map((s) => {
      if (
        extraUntaggedCount < 8 &&
        s.tagStatus === "accepted" &&
        !s.canonicalProductId &&
        !(s.conceptIds || []).some((c) => protectedConcepts.has(c))
      ) {
        extraUntaggedCount += 1;
        return { ...s, conceptIds: [], tagStatus: "untagged", canonicalProductId: null };
      }
      return assignCanonical(s);
    });
    return [...CORE_FIXTURES.map(assignCanonical), ...generated];
  }
  const skus = [...CORE_FIXTURES.map(assignCanonical)];
  const perMerchantCounts = new Map();
  for (const s of skus) {
    perMerchantCounts.set(s.merchantId, (perMerchantCounts.get(s.merchantId) || 0) + 1);
  }

  const merchantIds = Object.keys(MERCHANT_MAP).sort();
  for (const merchantId of merchantIds) {
    const merchant = MERCHANT_MAP[merchantId];
    const templates = VERTICAL_TEMPLATES[getVerticalKey(merchant.merchantType)];
    let idx = 0;
    while ((perMerchantCounts.get(merchantId) || 0) < 20) {
      const t = templates[idx % templates.length];
      const round = Math.floor(idx / templates.length) + 1;
      const suffix = round > 1 ? `-${round}` : "";
      const sourceSkuId = `${t.code}${suffix}`;
      const existingId = `sku:${merchantId}:${sourceSkuId}`;
      if (!skus.some((s) => s._id === existingId)) {
        const variantNote = round > 1 ? ` (Batch ${round})` : "";
        const leaveUntagged =
          extraUntaggedCount < 8 &&
          round >= 2 &&
          !t.conceptIds.includes("alcohol") &&
          !t.conceptIds.includes("beer") &&
          !t.conceptIds.includes("wine") &&
          !t.conceptIds.includes("red-wine") &&
          !t.conceptIds.includes("salmon") &&
          !t.conceptIds.includes("tuna");
        if (leaveUntagged) extraUntaggedCount += 1;
        skus.push(
          makeSku({
            merchantId,
            sourceSkuId,
            canonicalProductId: null,
            name: `${merchant.name.split(" ")[0]} ${t.name}${variantNote}`,
            description: `${t.desc} — offered by ${merchant.name}`,
            imageLinks: [t.img],
            attributes: { ...t.attrs },
            sourceMetadata: { posCategory: getVerticalKey(merchant.merchantType).toUpperCase(), catalogBatch: round },
            conceptIds: leaveUntagged ? [] : [...t.conceptIds],
            tagStatus: leaveUntagged ? "untagged" : "accepted",
          }),
        );
        perMerchantCounts.set(merchantId, (perMerchantCounts.get(merchantId) || 0) + 1);
      }
      idx++;
    }
  }

  return skus;
}

export const SEED_SKUS = buildAllSeedSkus();
