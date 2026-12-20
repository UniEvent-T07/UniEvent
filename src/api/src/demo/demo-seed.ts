import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import sharp from 'sharp';

export type DemoIdentity = { id: string; email: string; demo_slot: number };
export const demoNames = [
  'Quản trị viên demo',
  'Người tổ chức demo',
  'Người duyệt demo',
  'Người tham dự demo 1',
  'Người tham dự demo 2',
  'Người soát vé demo',
];

export async function seedDemo(
  client: PoolClient,
  runId: string,
  users: DemoIdentity[],
  now: Date,
) {
  // Submission validates decoded PNG/JPEG bytes, including existing posters.
  const poster =
    'data:image/png;base64,' +
    (
      await sharp(
        Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600"><rect width="1200" height="600" fill="#102d45"/><circle cx="1040" cy="120" r="250" fill="#176b7b"/><text x="100" y="245" font-family="Arial,sans-serif" font-size="100" font-weight="700" fill="#fff">UniEvent</text><text x="105" y="340" font-family="Arial,sans-serif" font-size="45" fill="#9de3dd">T07 DEMO</text></svg>',
        ),
      )
        .png()
        .toBuffer()
    ).toString('base64');
  const id = (name: string) => `demo_${runId}_${name}`;
  const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
  const bySlot = (slot: number) => users.find((u) => u.demo_slot === slot)!.id;
  const role = async (
    userId: string,
    name: string,
    scopeType: string | null = null,
    scopeId: string | null = null,
  ) => {
    await client.query(
      `INSERT INTO role_assignments (id,user_id,role,scope_type,scope_id)
      VALUES ($1,$2,$3,$4,$5)`,
      [randomUUID(), userId, name, scopeType, scopeId],
    );
  };
  for (const user of users) {
    // These are resource-local principals, not password identities. Root users
    // retain demo_slot and Supabase IDs; sessions only exist in public.
    await client.query(
      `INSERT INTO users (id,code,display_name,email,status,email_verified_at)
      VALUES ($1,$2,$3,$4,'ACTIVE',$5)`,
      [
        user.id,
        `demo_slot_${user.demo_slot}`,
        demoNames[user.demo_slot - 1],
        user.email,
        now,
      ],
    );
    await role(user.id, 'ATTENDEE');
  }
  await client.query(
    `INSERT INTO organisations (id,code,name,type) VALUES ($1,'DEMO-UNIT','Đơn vị duyệt demo','APPROVAL_UNIT')`,
    [id('unit')],
  );
  await client.query(
    `INSERT INTO organisations (id,code,name,type,approval_unit_id)
    VALUES ($1,'DEMO-CLUB','CLB UniEvent demo','CLUB',$2)`,
    [id('club'), id('unit')],
  );
  await role(bySlot(1), 'ADMINISTRATOR');
  await role(bySlot(2), 'ORGANISER', 'CLUB', id('club'));
  await role(bySlot(3), 'APPROVER', 'APPROVAL_UNIT', id('unit'));

  const events = [
    ['draft', 'Đề xuất nháp demo', 'DRAFT', 120],
    ['submitted', 'Đề xuất chờ duyệt demo', 'SUBMITTED', 120],
    ['approved', 'Sự kiện đã duyệt demo', 'APPROVED', 120],
    ['sale', 'Ngày hội UniEvent · đặt vé demo', 'PUBLISHED', 120],
    ['door', 'Ngày hội UniEvent · soát vé demo', 'PUBLISHED', -30],
  ] as const;
  for (const [key, title, status, start] of events) {
    await client.query(
      `INSERT INTO events
      (id,club_id,approval_unit_id,title,description,event_start,event_end,location,capacity,poster,status,created_by_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,'Hội trường demo',20,$8,$9,$10)`,
      [
        id(key),
        id('club'),
        id('unit'),
        title,
        'Dữ liệu giả lập dành riêng cho diễn tập UniEvent.',
        at(start),
        at(start + 180),
        poster,
        status,
        bySlot(2),
      ],
    );
    if (
      status === 'SUBMITTED' ||
      status === 'APPROVED' ||
      status === 'PUBLISHED'
    ) {
      await client.query(
        `INSERT INTO review_rounds (id,event_id,round_number,submitted_by_id,submitted_at)
        VALUES ($1,$2,1,$3,$4)`,
        [id(`${key}_round`), id(key), bySlot(2), at(-90)],
      );
      if (status !== 'SUBMITTED')
        await client.query(
          `INSERT INTO review_decisions
        (id,review_round_id,approver_id,decision,decided_at) VALUES ($1,$2,$3,'APPROVED',$4)`,
          [id(`${key}_decision`), id(`${key}_round`), bySlot(3), at(-80)],
        );
    }
    if (status === 'DRAFT' || status === 'SUBMITTED') continue;
    for (const [kind, price] of [
      ['free', 0],
      ['paid', 10000],
    ] as const) {
      const tt = id(`${key}_${kind}`);
      await client.query(
        `INSERT INTO ticket_types
        (id,event_id,name,price_vnd,quantity,per_account_limit,sales_start,sales_end)
        VALUES ($1,$2,$3,$4,10,3,$5,$6)`,
        [
          tt,
          id(key),
          price ? 'Vé trả phí sandbox' : 'Vé miễn phí',
          price,
          at(key === 'approved' ? 15 : -120),
          at(key === 'door' ? -31 : 90),
        ],
      );
      for (let i = 0; i < 10; i++)
        await client.query(
          'INSERT INTO allocations (id,ticket_type_id) VALUES ($1,$2)',
          [id(`${key}_${kind}_allocation_${i}`), tt],
        );
    }
  }
  for (const event of ['sale', 'door'])
    await role(bySlot(6), 'CHECKER', 'EVENT', id(event));
  // Three unscanned free tickets for camera rehearsals. They are visibly seeded;
  // they are not evidence of a real SePay payment or an outbound email.
  for (let i = 0; i < 3; i++) {
    const reservation = id(`door_reservation_${i}`);
    await client.query(
      `INSERT INTO reservations
      (id,attendee_id,ticket_type_id,status,price_vnd,request_code,created_at)
      VALUES ($1,$2,$3,'ISSUED',0,$4,$5)`,
      [
        reservation,
        bySlot(i === 2 ? 5 : 4),
        id('door_free'),
        `seed-${i}`,
        at(-60),
      ],
    );
    await client.query('UPDATE allocations SET reservation_id=$1 WHERE id=$2', [
      reservation,
      id(`door_free_allocation_${i}`),
    ]);
    await client.query(
      'INSERT INTO tickets (id,reservation_id,issued_at) VALUES ($1,$2,$3)',
      [id(`door_ticket_${i}`), reservation, at(-60)],
    );
  }
  await client.query(
    `INSERT INTO audit_logs (id,actor_id,action,target_type,target_id,result)
    VALUES ($1,$2,'DEMO_INITIALISED','DemoRun',$3,'SUCCESS')`,
    [randomUUID(), bySlot(1), runId],
  );
}
