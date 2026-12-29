-- Allow fractional marks in exam totals.
alter table public.sc_exam_submissions alter column max_score type numeric using max_score::numeric;
