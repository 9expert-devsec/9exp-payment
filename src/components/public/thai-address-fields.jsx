'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { lookupPostcode, unambiguousLocation } from '@/lib/address/postcode-index';
import { subDistrictFieldState } from '@/lib/address/sub-district-field-state';
import { Field, PublicInput } from '@/components/public/ui';

/**
 * Thai address input — postcode first. Ported from genesis-lab's
 * src/components/registration/ThaiAddressFields.jsx (@ dev 55343a8), restyled
 * with this app's public primitives. Behaviour is the same:
 *
 *   1. รหัสไปรษณีย์ (5 digits) → looks the postcode up in the bundled
 *      2026 dataset (src/data/postcode-index.generated.json, copied from genesis).
 *   2. One district behind the postcode → เขต/อำเภอ and จังหวัด fill at once,
 *      and แขวง/ตำบล becomes a pick-or-type list.
 *      Several districts (168 of 966 postcodes) → nothing fills until a
 *      แขวง/ตำบล is picked; a wrong-but-filled district on a tax document is
 *      worse than a blank one.
 *   3. Picking a แขวง/ตำบล sets all three fields from THAT option, so the
 *      tambon, district and province always belong together. If that replaces
 *      a district/province the customer typed, a line says so.
 *   4. A postcode not in the dataset → แขวง/ตำบล becomes typeable with a hint,
 *      so the form never dead-ends (the field is required).
 *   5. Changing the postcode clears the three derived fields, so values from a
 *      previous postcode are never submitted under a new one.
 *
 * One deliberate difference from genesis: the lookup runs in the postcode's
 * change handler instead of a useEffect (this repo's lint forbids setState in
 * an effect). Same outcome; it also means a postcode only re-fills the fields
 * when the customer edits it.
 *
 * Every field stays editable. Controlled: the parent owns the values.
 *
 * Props:
 * - value:    { addressLine, subDistrict, district, province, postalCode }
 * - onChange: (next) => void — receives the whole address object
 * - errors:   { addressLine, subDistrict, district, province, postalCode } RHF errors
 * - idPrefix: prefix for the input ids (default 'addr')
 */
export function ThaiAddressFields({ value, onChange, errors = {}, idPrefix = 'addr' }) {
  const [open, setOpen] = useState(false);
  const [correctedByChoice, setCorrectedByChoice] = useState(false);
  const boxRef = useRef(null);

  // Derived from the postcode on every render — the lookup is a property read
  // on a bundled object, so there is nothing to cache in state.
  const options = useMemo(() => lookupPostcode(value.postalCode), [value.postalCode]);
  const spansSeveralDistricts = new Set(options.map((o) => o.district)).size > 1;

  const field = subDistrictFieldState({
    postalCode: value.postalCode,
    optionCount: options.length,
  });

  const id = (k) => `${idPrefix}-${k}`;
  const hintId = id('subdistrict-hint');

  const update = (key, val) => onChange({ ...value, [key]: val });

  /**
   * The postcode drives the three derived fields, and it does so HERE (in the
   * change handler) rather than in an effect, so typing into แขวง/ตำบล can
   * never re-trigger it and wipe what is being typed.
   *
   * - not 5 digits, or not in the dataset → clear แขวง/ตำบล, เขต/อำเภอ,
   *   จังหวัด, so values from a previous postcode are never submitted with a
   *   new one.
   * - found → keep the chosen แขวง/ตำบล only if this postcode still serves it
   *   (and take its district/province from that option); otherwise fill
   *   district/province only when the postcode has a single district.
   */
  function handlePostcodeChange(raw) {
    const zip = raw.replace(/\D/g, '').slice(0, 5);
    setCorrectedByChoice(false);

    const found = lookupPostcode(zip);
    if (found.length === 0) {
      onChange({ ...value, postalCode: zip, subDistrict: '', district: '', province: '' });
      return;
    }

    const currentSub = value.subDistrict ?? '';
    const surviving = found.find((o) => o.subDistrict === currentSub);
    const settled = unambiguousLocation(zip);

    onChange({
      ...value,
      postalCode: zip,
      subDistrict: surviving ? currentSub : '',
      district: surviving ? surviving.district : (settled?.district ?? ''),
      province: surviving ? surviving.province : (settled?.province ?? ''),
    });
  }

  // Close the list on an outside click.
  useEffect(() => {
    const handler = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  function choose(option) {
    const changedSomethingTyped =
      (!!value.district && value.district !== option.district) ||
      (!!value.province && value.province !== option.province);

    onChange({
      ...value,
      subDistrict: option.subDistrict,
      district: option.district,
      province: option.province,
    });
    setCorrectedByChoice(changedSomethingTyped);
    setOpen(false);
  }

  const visible = options.filter(
    (o) => !value.subDistrict || o.subDistrict.includes(value.subDistrict)
  );

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-x-4 lg:gap-y-5">
      <Field
        id={id('addressLine')}
        label="ที่อยู่"
        required
        error={errors.addressLine}
        className="lg:col-span-2"
      >
        <PublicInput
          id={id('addressLine')}
          autoComplete="address-line1"
          placeholder="บ้านเลขที่ หมู่ ถนน อาคาร"
          invalid={errors.addressLine}
          value={value.addressLine ?? ''}
          onChange={(e) => update('addressLine', e.target.value)}
        />
      </Field>

      <Field id={id('postalCode')} label="รหัสไปรษณีย์" required error={errors.postalCode}>
        <PublicInput
          id={id('postalCode')}
          inputMode="numeric"
          autoComplete="postal-code"
          maxLength={5}
          placeholder="เช่น 10400"
          invalid={errors.postalCode}
          value={value.postalCode ?? ''}
          onChange={(e) => handlePostcodeChange(e.target.value)}
        />
      </Field>

      <Field id={id('subDistrict')} label="แขวง / ตำบล" required error={errors.subDistrict}>
        <div className="relative" ref={boxRef}>
          <PublicInput
            id={id('subDistrict')}
            role="combobox"
            aria-autocomplete="list"
            aria-haspopup="listbox"
            aria-expanded={open && visible.length > 0}
            aria-describedby={field.hint ? hintId : undefined}
            autoComplete="address-level3"
            placeholder={field.placeholder}
            readOnly={field.readOnly}
            invalid={errors.subDistrict}
            value={value.subDistrict ?? ''}
            onChange={(e) => {
              update('subDistrict', e.target.value);
              setOpen(true);
            }}
            onFocus={() => options.length > 0 && setOpen(true)}
          />

          {open && visible.length > 0 ? (
            <ul
              role="listbox"
              className="absolute z-50 mt-1 max-h-60 w-full overflow-y-auto rounded-[10px] border border-[var(--surface-border)] bg-white py-1 shadow-lg"
            >
              {visible.map((o) => {
                const selected = value.subDistrict === o.subDistrict;
                return (
                  <li
                    // One postcode can serve the same แขวง name in two districts.
                    key={`${o.subDistrict}|${o.district}`}
                    role="option"
                    aria-selected={selected}
                    // mousedown, not click: fires before the input's blur.
                    onMouseDown={(e) => {
                      e.preventDefault();
                      choose(o);
                    }}
                    className={cn(
                      'cursor-pointer px-3.5 py-2.5 text-base text-[var(--text-primary)]',
                      selected
                        ? 'bg-[rgba(36,134,255,0.08)] font-medium'
                        : 'hover:bg-[var(--surface-muted)]'
                    )}
                  >
                    {o.subDistrict}
                    {spansSeveralDistricts ? (
                      <span className="ml-2 text-xs text-[var(--text-muted)]">{o.district}</span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      </Field>

      {field.hint ? (
        <p id={hintId} className="-mt-2 text-xs text-amber-700 lg:col-span-2">
          {field.hint}
        </p>
      ) : null}

      {correctedByChoice ? (
        <p className="-mt-2 text-xs text-[var(--text-secondary)] lg:col-span-2">
          อัปเดต เขต/อำเภอ และ จังหวัด ให้ตรงกับแขวง/ตำบลที่เลือก
        </p>
      ) : null}

      <Field id={id('district')} label="เขต / อำเภอ" required error={errors.district}>
        <PublicInput
          id={id('district')}
          autoComplete="address-level2"
          placeholder="อัตโนมัติเมื่อกรอกรหัสไปรษณีย์"
          invalid={errors.district}
          value={value.district ?? ''}
          onChange={(e) => update('district', e.target.value)}
        />
      </Field>

      <Field id={id('province')} label="จังหวัด" required error={errors.province}>
        <PublicInput
          id={id('province')}
          autoComplete="address-level1"
          placeholder="อัตโนมัติเมื่อกรอกรหัสไปรษณีย์"
          invalid={errors.province}
          value={value.province ?? ''}
          onChange={(e) => update('province', e.target.value)}
        />
      </Field>
    </div>
  );
}
