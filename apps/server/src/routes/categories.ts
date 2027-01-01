import {
  type CategoryWithSubs,
  createCategoryBody,
  idParam,
  listCategoriesQuery,
  updateCategoryBody,
} from "@fin/schemas";
import { and, eq, exists, inArray, isNull, or } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import type { FastifyPluginAsync } from "fastify";

import { schema } from "../db/index.js";
import { db } from "../db/index.js";
import { findOwned } from "../lib/authz.js";
import { groupBy } from "../lib/collections.js";
import { HttpError } from "../lib/http-error.js";

export const categoryRoutes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", app.authenticate);

  app.get("/", async (req): Promise<CategoryWithSubs[]> => {
    const { includeDeleted } = listCategoriesQuery.parse(req.query);
    // Live, or with `includeDeleted`, deleted with a line that uses it.
    const listed = (deletedAt: PgColumn, lineColumn: PgColumn, id: PgColumn) =>
      includeDeleted
        ? or(
            isNull(deletedAt),
            exists(
              db
                .select({ id: schema.transactionLines.id })
                .from(schema.transactionLines)
                .where(eq(lineColumn, id)),
            ),
          )
        : isNull(deletedAt);
    const catRows = await db
      .select({
        id: schema.categories.id,
        kind: schema.categories.kind,
        name: schema.categories.name,
        askForSubcategory: schema.categories.askForSubcategory,
      })
      .from(schema.categories)
      .where(
        and(
          eq(schema.categories.workspaceId, req.auth.workspaceId),
          listed(
            schema.categories.deletedAt,
            schema.transactionLines.categoryId,
            schema.categories.id,
          ),
        ),
      )
      .orderBy(schema.categories.name);

    const catIds = catRows.map((c) => c.id);
    const subRows =
      catIds.length > 0
        ? await db
            .select({
              id: schema.subcategories.id,
              categoryId: schema.subcategories.categoryId,
              name: schema.subcategories.name,
            })
            .from(schema.subcategories)
            .where(
              and(
                inArray(schema.subcategories.categoryId, catIds),
                listed(
                  schema.subcategories.deletedAt,
                  schema.transactionLines.subcategoryId,
                  schema.subcategories.id,
                ),
              ),
            )
            .orderBy(schema.subcategories.name)
        : [];
    const subsByCategory = groupBy(subRows, (s) => s.categoryId);
    return catRows.map((c) => ({
      ...c,
      subcategories: (subsByCategory.get(c.id) ?? []).map((s) => ({
        id: s.id,
        name: s.name,
      })),
    }));
  });

  app.post("/", async (req, reply) => {
    const body = createCategoryBody.parse(req.body);
    const [row] = await db
      .insert(schema.categories)
      .values({
        workspaceId: req.auth.workspaceId,
        kind: body.kind,
        name: body.name,
      })
      .returning({
        id: schema.categories.id,
        kind: schema.categories.kind,
        name: schema.categories.name,
        askForSubcategory: schema.categories.askForSubcategory,
      });
    return reply.code(201).send({ ...row, subcategories: [] });
  });

  app.patch("/:id", async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const body = updateCategoryBody.parse(req.body);
    const existing = await findOwned(
      schema.categories,
      id,
      req.auth.workspaceId,
    );
    if (!existing) return reply.code(404).send({ error: "Not found" });

    await db.transaction(async (tx) => {
      const updatedAt = new Date();
      await tx
        .update(schema.categories)
        .set({
          name: body.name,
          askForSubcategory: body.askForSubcategory,
          updatedAt,
        })
        .where(eq(schema.categories.id, id));

      const ownLive = and(
        eq(schema.subcategories.categoryId, id),
        isNull(schema.subcategories.deletedAt),
      );
      // Soft-delete, and first: the others may take these ones' names.
      await tx
        .update(schema.subcategories)
        .set({ deletedAt: updatedAt, updatedAt })
        .where(
          and(
            ownLive,
            inArray(schema.subcategories.id, body.deletedSubcategoryIds ?? []),
          ),
        );
      for (const sub of body.subcategories ?? []) {
        if (!sub.id) {
          await tx
            .insert(schema.subcategories)
            .values({ categoryId: id, name: sub.name });
          continue;
        }
        const renamed = await tx
          .update(schema.subcategories)
          .set({ name: sub.name, updatedAt })
          .where(and(ownLive, eq(schema.subcategories.id, sub.id)))
          .returning({ id: schema.subcategories.id });
        if (renamed.length === 0) {
          throw new HttpError(400, "Subcategory not found");
        }
      }
    });
    return reply.code(204).send();
  });

  app.delete("/:id", async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const existing = await findOwned(
      schema.categories,
      id,
      req.auth.workspaceId,
    );
    if (!existing) return reply.code(404).send({ error: "Not found" });

    // Soft-delete
    await db
      .update(schema.categories)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(schema.categories.id, id));
    return reply.code(204).send();
  });
};
