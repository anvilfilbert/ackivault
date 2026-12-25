import { z } from "zod";

export const decimalSchema = z.string().regex(/^(0|[1-9][0-9]*)$/);
export const hashSchema = z.string().regex(/^[0-9a-f]{64}$/);
export const addressSchema = z.string().regex(/^[0-9a-f]{64}:[0-9a-f]{64}$/);
