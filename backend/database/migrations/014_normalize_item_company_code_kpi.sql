-- Pilarweb 014: normalize item company code to PilarGroup canonical company code
USE pilarweb;

UPDATE requests
SET item_company_code='KPI',
    item_company_name='PT Kato Piagam Indonesia'
WHERE item_company_code='KATO';

UPDATE finance_invoice_groups
SET item_company_code='KPI',
    item_company_name='PT Kato Piagam Indonesia'
WHERE item_company_code='KATO';
