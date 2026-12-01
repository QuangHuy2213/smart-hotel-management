-- Migration riêng: 20261001001000_partner_tables_rls/migration.sql
-- Bảo vệ 4 bảng mới được tạo trong schema public của Supabase.
-- Không tạo policy cho anon/authenticated. Backend dùng kết nối Prisma
-- với role owner/BYPASSRLS; seed kiểm tra role kết nối trước khi ghi.
-- Không sửa file migration đã applied.

BEGIN;

ALTER TABLE "public"."partners" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."partner_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."hotel_modules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."platform_commissions" ENABLE ROW LEVEL SECURITY;

COMMIT;
