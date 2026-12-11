import { z } from 'zod';
import {
  THAI_PHONE_ERROR_MESSAGE,
  formatThaiPhone,
  isValidThaiPhone,
  thaiPhone,
} from '../phone/thai-phone.js';

/**
 * Public quotation request form. Shared by the client form (via zodResolver) and
 * the createQuotationAction server action — one source of truth, so a rule can
 * never drift between the two.
 *
 * The server MUST re-parse with this schema. Client-side validation is a UX
 * affordance, not a trust boundary.
 *
 * NOTE: no price field appears anywhere in this schema, deliberately. Pricing is
 * recomputed server-side from the database course. There is nothing here for a
 * tampered client to submit that could move the total.
 */

const required = (message) => z.string().trim().min(1, message);

/**
 * Phone rules are genesis-lab's (lib/phone/thai-phone.js): 06/08/09 → 10 digits;
 * 01–05/07 → 9 digits plus an optional 1–5 digit extension ("ต่อ"); +66 is
 * normalised to 0; other country codes as "+" and 8–15 digits. The transform
 * stores the FORMATTED string ("02-219-4304 ต่อ 10155"), so the PDF and email
 * print it as-is.
 */
const phoneRequired = thaiPhone(
  required('กรุณากรอกเบอร์โทรศัพท์'),
  THAI_PHONE_ERROR_MESSAGE
);

// Optional phone: blank passes and stays blank; anything typed must be valid.
const phoneOptional = z
  .string()
  .trim()
  .default('')
  .refine((v) => v === '' || isValidThaiPhone(v), THAI_PHONE_ERROR_MESSAGE)
  .transform((v) => (v === '' ? '' : formatThaiPhone(v) ?? v));

const personSchema = z.object({
  firstName: z.string().trim().default(''),
  lastName: z.string().trim().default(''),
  email: z.string().trim().default(''),
  phone: phoneOptional,
});

export const quotationFormSchema = z
  .object({
    courseId: required('กรุณาเลือกหลักสูตร'),

    coordinator: z.object({
      firstName: required('กรุณากรอกชื่อ'),
      lastName: required('กรุณากรอกนามสกุล'),
      email: required('กรุณากรอกอีเมล').pipe(
        z.email('รูปแบบอีเมลไม่ถูกต้อง')
      ),
      phone: phoneRequired,
    }),

    attendeesCount: z.coerce
      .number('กรุณากรอกจำนวนผู้เข้าอบรม')
      .int('ต้องเป็นจำนวนเต็ม')
      .min(1, 'อย่างน้อย 1 คน')
      .max(50, 'สูงสุด 50 คน'),

    attendeesListProvided: z.boolean(),
    attendees: z.array(personSchema).default([]),

    // Form-only: drives the auto-fill of attendee #1. Never persisted.
    coordinatorIsAttending: z.boolean().default(false),

    invoice: z.object({
      type: z.enum(['individual', 'corporate'], {
        message: 'กรุณาเลือกประเภทผู้ออกใบเสร็จ',
      }),
      companyName: z.string().trim().default(''),
      branch: z.string().trim().default(''),
      taxId: z.string().trim().default(''),
      addressLine: z.string().trim().default(''),
      subDistrict: z.string().trim().default(''),
      district: z.string().trim().default(''),
      province: z.string().trim().default(''),
      postalCode: z.string().trim().default(''),
    }),

    notes: z.string().trim().max(500, 'ยาวเกิน 500 ตัวอักษร').optional().default(''),
  })
  .superRefine((data, ctx) => {
    // ---- Attendee list ----
    // When the list is not provided the array is ignored entirely and persisted
    // as []; validating it would block a legitimate "names to follow" request.
    if (data.attendeesListProvided) {
      if (data.attendees.length !== data.attendeesCount) {
        ctx.addIssue({
          code: 'custom',
          path: ['attendees'],
          message: `กรุณากรอกรายชื่อให้ครบ ${data.attendeesCount} คน`,
        });
      }

      data.attendees.forEach((attendee, i) => {
        if (!attendee.firstName?.trim()) {
          ctx.addIssue({
            code: 'custom',
            path: ['attendees', i, 'firstName'],
            message: 'กรุณากรอกชื่อ',
          });
        }
        if (!attendee.lastName?.trim()) {
          ctx.addIssue({
            code: 'custom',
            path: ['attendees', i, 'lastName'],
            message: 'กรุณากรอกนามสกุล',
          });
        }
        // Phone is optional per attendee; email is not.
        const email = attendee.email?.trim();
        if (!email) {
          ctx.addIssue({
            code: 'custom',
            path: ['attendees', i, 'email'],
            message: 'กรุณากรอกอีเมล',
          });
        } else if (!z.email().safeParse(email).success) {
          ctx.addIssue({
            code: 'custom',
            path: ['attendees', i, 'email'],
            message: 'รูปแบบอีเมลไม่ถูกต้อง',
          });
        }
      });
    }

    // ---- Invoice ----
    const { type, companyName, taxId } = data.invoice;

    if (type === 'corporate') {
      if (!companyName?.trim()) {
        ctx.addIssue({
          code: 'custom',
          path: ['invoice', 'companyName'],
          message: 'กรุณากรอกชื่อบริษัท',
        });
      }
      if (!taxId?.trim()) {
        ctx.addIssue({
          code: 'custom',
          path: ['invoice', 'taxId'],
          message: 'กรุณากรอกเลขประจำตัวผู้เสียภาษี',
        });
      } else if (!/^\d{13}$/.test(taxId.trim())) {
        ctx.addIssue({
          code: 'custom',
          path: ['invoice', 'taxId'],
          message: 'เลขประจำตัวผู้เสียภาษีต้องเป็นตัวเลข 13 หลัก',
        });
      }
    } else if (taxId?.trim() && !/^\d{13}$/.test(taxId.trim())) {
      // Individual: tax id is optional, but a supplied one must still be valid —
      // a malformed number on a tax document is worse than no number.
      ctx.addIssue({
        code: 'custom',
        path: ['invoice', 'taxId'],
        message: 'เลขประจำตัวผู้เสียภาษีต้องเป็นตัวเลข 13 หลัก',
      });
    }

    // ---- Branch ----
    // The form stores "สำนักงานใหญ่" or "สาขาที่ 00001". A branch value must
    // carry exactly 5 digits — the Revenue Department's branch-number format —
    // so a forged/odd value like "สาขาที่ 12" never prints on a tax document.
    const branch = data.invoice.branch?.trim() || '';
    if (branch.startsWith('สาขาที่') && !/^สาขาที่\s?\d{5}$/.test(branch)) {
      ctx.addIssue({
        code: 'custom',
        path: ['invoice', 'branch'],
        message: 'เลขที่สาขาต้องเป็นตัวเลข 5 หลัก',
      });
    }

    // ---- Address (required for both types; it prints on the document) ----
    if (!data.invoice.addressLine?.trim()) {
      ctx.addIssue({
        code: 'custom',
        path: ['invoice', 'addressLine'],
        message: 'กรุณากรอกที่อยู่',
      });
    }
    if (!data.invoice.subDistrict?.trim()) {
      ctx.addIssue({
        code: 'custom',
        path: ['invoice', 'subDistrict'],
        message: 'กรุณากรอกแขวง / ตำบล',
      });
    }
    if (!data.invoice.district?.trim()) {
      ctx.addIssue({
        code: 'custom',
        path: ['invoice', 'district'],
        message: 'กรุณากรอกเขต / อำเภอ',
      });
    }
    if (!data.invoice.province?.trim()) {
      ctx.addIssue({
        code: 'custom',
        path: ['invoice', 'province'],
        message: 'กรุณากรอกจังหวัด',
      });
    }
    const postalCode = data.invoice.postalCode?.trim();
    if (!postalCode) {
      ctx.addIssue({
        code: 'custom',
        path: ['invoice', 'postalCode'],
        message: 'กรุณากรอกรหัสไปรษณีย์',
      });
    } else if (!/^\d{5}$/.test(postalCode)) {
      ctx.addIssue({
        code: 'custom',
        path: ['invoice', 'postalCode'],
        message: 'รหัสไปรษณีย์ต้องเป็นตัวเลข 5 หลัก',
      });
    }
  });
