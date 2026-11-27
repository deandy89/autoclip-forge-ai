export interface CreditPack {
  id: string;
  label: string;
  minutes: number;
  priceUsdLabel: string;
  priceIdrLabel: string;
  amountUsdCents: number;
  amountIdr: number;
  description: string;
}

export const CREDIT_PACKS: CreditPack[] = [
  {
    id: "creator-60",
    label: "Creator Pack",
    minutes: 60,
    priceUsdLabel: "$19",
    priceIdrLabel: "Rp 299.000",
    amountUsdCents: 1900,
    amountIdr: 299000,
    description: "60 minutes of AI hook detection & 9:16 exports.",
  },
  {
    id: "growth-200",
    label: "Growth Team Pack",
    minutes: 200,
    priceUsdLabel: "$49",
    priceIdrLabel: "Rp 749.000",
    amountUsdCents: 4900,
    amountIdr: 749000,
    description: "200 minutes for podcast studios and growth teams.",
  },
  {
    id: "agency-500",
    label: "Agency Volume Pack",
    minutes: 500,
    priceUsdLabel: "$99",
    priceIdrLabel: "Rp 1.499.000",
    amountUsdCents: 9900,
    amountIdr: 1499000,
    description: "500 minutes for agencies scaling daily vertical clips.",
  },
];

export function findCreditPackById(packId: string): CreditPack | undefined {
  return CREDIT_PACKS.find((pack) => pack.id === packId);
}
