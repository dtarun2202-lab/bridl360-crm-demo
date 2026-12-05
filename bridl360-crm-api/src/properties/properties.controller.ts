import { Body, ConflictException, Controller, Get, Inject, Module, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { KYSELY, type DB } from '../db/db.js';
import { PROPERTY_TYPES } from '../db/schema.js';
import { escapeLike } from '../common/phone.js';
import { Roles } from '../auth/decorators.js';

const propertySchema = z.strictObject({
  code: z.string().trim().regex(/^[A-Za-z0-9-]{2,30}$/, 'letters, digits and dashes only').transform((c) => c.toUpperCase()),
  title: z.string().trim().min(1).max(160),
  location: z.string().trim().min(1).max(120),
  city: z.string().trim().min(1).max(80).default('Hyderabad'),
  type: z.enum(PROPERTY_TYPES),
  bhk: z.string().trim().max(40).nullable().optional(),
  price: z.number().int().nonnegative().max(1e12),
  areaSqft: z.number().int().positive().max(10_000_000).nullable().optional(),
  possession: z.string().trim().max(80).nullable().optional(),
  status: z.enum(['available', 'upcoming', 'sold_out']).default('available'),
});

const listSchema = z.object({
  location: z.string().max(120).optional(),
  type: z.enum(PROPERTY_TYPES).optional(),
  status: z.enum(['available', 'upcoming', 'sold_out']).optional(),
  priceMin: z.coerce.number().int().nonnegative().optional(),
  priceMax: z.coerce.number().int().nonnegative().optional(),
  q: z.string().trim().min(1).max(100).optional(),
});

function toRow(b: Partial<z.infer<typeof propertySchema>>) {
  return {
    ...(b.code !== undefined && { code: b.code }),
    ...(b.title !== undefined && { title: b.title }),
    ...(b.location !== undefined && { location: b.location }),
    ...(b.city !== undefined && { city: b.city }),
    ...(b.type !== undefined && { type: b.type }),
    ...(b.bhk !== undefined && { bhk: b.bhk }),
    ...(b.price !== undefined && { price: b.price }),
    ...(b.areaSqft !== undefined && { area_sqft: b.areaSqft }),
    ...(b.possession !== undefined && { possession: b.possession }),
    ...(b.status !== undefined && { status: b.status }),
  };
}

@Controller('properties')
export class PropertiesController {
  constructor(@Inject(KYSELY) private readonly db: DB) {}

  @Get()
  list(@Query({ schema: listSchema }) f: z.infer<typeof listSchema>) {
    let q = this.db.selectFrom('properties').selectAll();
    if (f.location) q = q.where('location', '=', f.location);
    if (f.type) q = q.where('type', '=', f.type);
    if (f.status) q = q.where('status', '=', f.status);
    if (f.priceMin !== undefined) q = q.where('price', '>=', f.priceMin);
    if (f.priceMax !== undefined) q = q.where('price', '<=', f.priceMax);
    if (f.q) q = q.where((eb) => eb.or([eb('title', 'ilike', `%${escapeLike(f.q!)}%`), eb('code', 'ilike', `%${escapeLike(f.q!)}%`)]));
    return q.orderBy('title').limit(500).execute();
  }

  @Get(':id')
  async get(@Param('id', { schema: z.uuid() }) id: string) {
    const p = await this.db.selectFrom('properties').selectAll().where('id', '=', id).executeTakeFirst();
    if (!p) throw new NotFoundException('Property not found.');
    return p;
  }

  @Roles('admin', 'manager')
  @Post()
  async create(@Body({ schema: propertySchema }) b: z.infer<typeof propertySchema>) {
    const row = await this.db
      .insertInto('properties')
      .values(toRow(b) as Required<ReturnType<typeof toRow>> & { code: string; title: string; location: string; type: (typeof PROPERTY_TYPES)[number]; price: number })
      .onConflict((oc) => oc.column('code').doNothing())
      .returningAll()
      .executeTakeFirst();
    if (!row) throw new ConflictException('A property with this code already exists.');
    return row;
  }

  @Roles('admin', 'manager')
  @Patch(':id')
  async update(@Param('id', { schema: z.uuid() }) id: string, @Body({ schema: propertySchema.partial() }) b: Partial<z.infer<typeof propertySchema>>) {
    const row = await this.db
      .updateTable('properties')
      .set({ ...toRow(b), updated_at: new Date() })
      .where('id', '=', id)
      .returningAll()
      .executeTakeFirst();
    if (!row) throw new NotFoundException('Property not found.');
    return row;
  }
}

@Module({ controllers: [PropertiesController] })
export class PropertiesModule {}
