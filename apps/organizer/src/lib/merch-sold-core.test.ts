import { describe, expect, it } from 'vitest';
import type { MerchLine } from '@kgc/shared';
import { merchSold, merchSoldCsv } from './merch-sold-core';

const line = (l: Partial<MerchLine> & Pick<MerchLine, 'itemId' | 'name' | 'quantity'>): MerchLine => ({
  unitPriceCents: 3500,
  ...l,
});
const shirt = (optionLabel: string, size: MerchLine['size'], quantity = 1) =>
  line({ itemId: 'tshirt', name: 'T-shirt', optionId: optionLabel.toLowerCase(), optionLabel, size, quantity });
const socks = (quantity = 1) => line({ itemId: 'socks', name: 'KGC socks', quantity, unitPriceCents: 1500 });

/** Parse back the body lines, without the BOM and the trailing CRLF. */
const lines = (csv: string) => csv.replace(/^﻿/, '').replace(/\r\n$/, '').split('\r\n');

describe('merchSold', () => {
  it('counts paid orders and leaves refunded, cancelled, pending and demo out', () => {
    const sold = merchSold([
      { status: 'paid', merch: [shirt('Graph', 'M', 2), socks()] },
      { status: 'paid', merch: [shirt('Graph', 'M'), shirt('Logo', 'XL')] },
      { status: 'partially_refunded', merch: [socks(3)] },
      { status: 'refunded', merch: [shirt('Graph', 'M', 5), socks(5)] },
      { status: 'cancelled', merch: [socks(4)] },
      { status: 'pending', merch: [socks(4)] },
      { status: 'paid', channel: 'demo', merch: [socks(9)] },
      { status: 'paid', merch: [] },
      { status: 'paid' },
    ]);
    expect(sold.orders).toBe(3);
    expect(sold.rows.map((r) => [r.name, r.optionLabel ?? '', r.size ?? '', r.quantity])).toEqual([
      ['KGC socks', '', '', 4],
      ['T-shirt', 'Graph', 'M', 3],
      ['T-shirt', 'Logo', 'XL', 1],
    ]);
  });
});

describe('merchSoldCsv', () => {
  it('writes the table rows and the paid-order count, and nothing about the buyer', () => {
    const csv = merchSoldCsv(
      merchSold([
        { status: 'paid', merch: [shirt('Graph', 'S'), shirt('Graph', 'XXL', 2)] },
        { status: 'refunded', merch: [shirt('Graph', 'S', 7)] },
      ]),
    );
    expect(csv.startsWith('﻿')).toBe(true);
    expect(lines(csv)).toEqual([
      'Item,Design,Size,Quantity',
      'T-shirt,Graph,S,1',
      'T-shirt,Graph,XXL,2',
      'Paid orders counted,,,1',
    ]);
  });

  it('is a header and a zero count when nothing has sold', () => {
    expect(lines(merchSoldCsv(merchSold([])))).toEqual(['Item,Design,Size,Quantity', 'Paid orders counted,,,0']);
    expect(lines(merchSoldCsv(merchSold([{ status: 'refunded', merch: [socks(2)] }])))).toEqual([
      'Item,Design,Size,Quantity',
      'Paid orders counted,,,0',
    ]);
  });

  it('quotes commas and quotes and defuses formulas in item and design names', () => {
    const csv = merchSoldCsv(
      merchSold([
        {
          status: 'paid',
          merch: [
            line({ itemId: 'a', name: '=HYPERLINK("http://x")', quantity: 1 }),
            line({ itemId: 'b', name: 'Mug, large', optionId: 'q', optionLabel: 'Say "hi"', quantity: 1 }),
            line({ itemId: 'c', name: '+1 pack', optionId: 'r', optionLabel: '@cmd', quantity: 1 }),
          ],
        },
      ]),
    );
    const body = lines(csv);
    expect(body).toContain('"\t=HYPERLINK(""http://x"")",,,1');
    expect(body).toContain('"Mug, large","Say ""hi""",,1');
    expect(body).toContain('\t+1 pack,\t@cmd,,1');
  });
});

describe('a free T-shirt from a promo code (T582)', () => {
  it('is on the pickup list and its CSV under its design and size, like any other shirt', () => {
    const free = { ...shirt('Graph', 'M'), unitPriceCents: 0, promotionCode: 'ALUMNI' };
    const sold = merchSold([{ status: 'paid', merch: [shirt('Graph', 'M'), free] }]);
    expect(sold.rows).toEqual([{ itemId: 'tshirt', name: 'T-shirt', optionLabel: 'Graph', size: 'M', quantity: 2 }]);
    expect(lines(merchSoldCsv(sold))).toContain('T-shirt,Graph,M,2');
  });
});
