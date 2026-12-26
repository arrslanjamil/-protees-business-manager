-- Per-piece employees (pattern masters) get "Extras" instead of overtime; this stores what the extra was for.
alter table salary_payments add column if not exists extras_description text;
