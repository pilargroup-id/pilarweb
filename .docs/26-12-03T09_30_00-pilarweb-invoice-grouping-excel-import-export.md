# Pilarweb — Finance Invoice Grouping Excel Import / Export

## Scope

Fitur ini menambah import dan export Excel pada Finance Invoice Grouping berdasarkan SOT `backend(3).zip`.

Canonical company code yang dipakai backend:

```text
KPI = PT Kato Piagam Indonesia
PNM = PT Pilar Niaga Makmur
```

`KATO` hanya diterima sebagai legacy alias dan dinormalisasi menjadi `KPI`.

---

## Endpoint

### Download Import Template

```http
GET /api/finance/invoice-groups/import-template
```

Response berupa file `.xlsx` dengan kolom:

```text
Invoice Number | PB Number | Note
```

### Import Invoice Grouping

```http
POST /api/finance/invoice-groups/import
```

Authorization: user harus memiliki akses `FINANCE`.

Recommended request dari Frontend:

```http
Content-Type: multipart/form-data
```

Form field file:

```text
file
```

Format Excel:

```text
Invoice Number | PB Number     | Note
INV-001        | PB261100001   | November
INV-001        | PB261100002   | November
INV-002        | PB261100008   | Kato
```

Satu row = satu PB. Nomor invoice yang sama pada beberapa row berarti PB-PB tersebut masuk ke invoice group yang sama.

Backend validation:

- PB harus ada.
- `request_origin = NORMAL`.
- Request harus `COMPLETED`.
- `invoice_status = READY_TO_INVOICE` untuk PB yang belum tergroup.
- Company snapshot PB wajib tersedia.
- Semua PB pada satu invoice harus company yang sama.
- PB tidak boleh aktif pada invoice lain.
- Invoice existing dapat ditambah PB baru selama company sama.
- Jika PB sudah ada pada invoice yang sama, row tersebut di-skip, bukan diduplikasi.
- Jika ada satu row invalid, seluruh import di-rollback.
- Maksimum 5000 row per file.

Contoh response sukses:

```json
{
  "success": true,
  "message": "Invoice grouping import completed",
  "data": {
    "rows_processed": 3,
    "invoice_groups_created": 2,
    "invoice_groups_existing": 0,
    "pb_assigned": 3,
    "pb_skipped_already_grouped": 0,
    "invoices": [
      {
        "invoice_number": "INV-001",
        "company_code": "PNM",
        "assigned": 2,
        "skipped": 0
      }
    ]
  }
}
```

### Export Invoice Grouping

```http
GET /api/finance/invoice-groups/export
```

Response berupa `.xlsx`.

Optional query:

```text
company_code=KPI|PNM
search=
date_from=YYYY-MM-DD
date_to=YYYY-MM-DD
include_removed=true|false
```

Default `include_removed=false`, sehingga export hanya berisi membership invoice yang masih aktif.

Jika:

```http
GET /api/finance/invoice-groups/export?include_removed=true
```

hasil export juga mencakup histori PB yang sudah di-remove dari invoice group.

Kolom export:

```text
Invoice Number
Company Code
Company Name
PB Number
Request Status
Invoice Status
Requester
Requester Department
Target Department
Purpose
PB Completed At
Grouped At
Grouped By
Membership Status
Removed At
Removed By
Removal Reason
Invoice Note
Invoice Created At
Invoice Created By
```

---

## Frontend Recommendation

Pada halaman Invoice Grouping tambahkan action:

```text
[Download Template] [Import Excel] [Export Excel]
```

Import:

1. User pilih `.xlsx`.
2. Upload sebagai `multipart/form-data`, field `file`.
3. Setelah sukses, refresh list Invoice Group dan Eligible PB.
4. Tampilkan summary `pb_assigned`, `pb_skipped_already_grouped`, dan jumlah invoice yang dibuat/existing.

Export:

Gunakan filter halaman saat ini untuk membentuk query export. File response harus diperlakukan sebagai Blob/attachment, bukan JSON.

---

## Database

Migration tambahan:

```text
backend/database/migrations/014_normalize_item_company_code_kpi.sql
```

Migration ini hanya menormalisasi legacy company code:

```text
KATO -> KPI
```

pada:

```text
requests.item_company_code
finance_invoice_groups.item_company_code
```

Tidak ada tabel baru untuk fitur import/export.
