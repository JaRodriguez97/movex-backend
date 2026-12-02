CREATE TYPE "user_role" AS ENUM (
  'CLIENT',
  'DRIVER',
  'ADMIN'
);

CREATE TYPE "user_status" AS ENUM (
  'PENDING',
  'ACTIVE',
  'SUSPENDED',
  'BLOCKED'
);

CREATE TYPE "driver_status" AS ENUM (
  'OFFLINE',
  'AVAILABLE',
  'BUSY',
  'SUSPENDED'
);

CREATE TYPE "vehicle_type" AS ENUM (
  'MOTORCYCLE',
  'CAR',
  'VAN',
  'BICYCLE'
);

CREATE TYPE "service_type" AS ENUM (
  'DELIVERY',
  'TRANSPORT'
);

CREATE TYPE "service_status" AS ENUM (
  'PENDING',
  'SEARCHING_DRIVER',
  'ACCEPTED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED'
);

CREATE TYPE "payment_method" AS ENUM (
  'CASH',
  'TRANSFER'
);

CREATE TYPE "wallet_transaction_type" AS ENUM (
  'RECHARGE',
  'COMMISSION_DISCOUNT',
  'MANUAL_ADJUSTMENT'
);

CREATE TYPE "recharge_status" AS ENUM (
  'PENDING',
  'APPROVED',
  'REJECTED'
);

CREATE TYPE "address_type" AS ENUM (
  'HOME',
  'WORK',
  'FAVORITE',
  'OTHER'
);

CREATE TYPE "notification_type" AS ENUM (
  'SYSTEM',
  'SERVICE',
  'RECHARGE',
  'SUPPORT'
);

CREATE TYPE "notification_channel" AS ENUM (
  'PUSH',
  'IN_APP'
);

CREATE TYPE "notification_status" AS ENUM (
  'PENDING',
  'SENT',
  'READ',
  'FAILED'
);

CREATE TYPE "support_ticket_status" AS ENUM (
  'OPEN',
  'IN_PROGRESS',
  'RESOLVED',
  'CLOSED'
);

CREATE TYPE "support_ticket_priority" AS ENUM (
  'LOW',
  'MEDIUM',
  'HIGH'
);

CREATE TYPE "support_message_sender_type" AS ENUM (
  'USER',
  'ADMIN',
  'SYSTEM'
);

CREATE TYPE "device_platform" AS ENUM (
  'ANDROID',
  'IOS',
  'WEB'
);

CREATE TYPE "device_status" AS ENUM (
  'ACTIVE',
  'LOGGED_OUT',
  'BLOCKED'
);

CREATE TYPE "location_tracking_type" AS ENUM (
  'DRIVER_ONLINE',
  'DRIVER_SERVICE',
  'CUSTOMER_SERVICE'
);

CREATE TYPE "driver_document_type" AS ENUM (
  'ID_DOCUMENT',
  'DRIVER_LICENSE',
  'VEHICLE_CARD',
  'SOAT',
  'TECHNICAL_REVIEW',
  'PROFILE_PHOTO'
);

CREATE TYPE "driver_document_status" AS ENUM (
  'PENDING',
  'APPROVED',
  'REJECTED'
);

CREATE TABLE "users" (
  "id" uuid PRIMARY KEY,
  "role" user_role,
  "status" user_status,
  "first_name" varchar,
  "last_name" varchar,
  "email" varchar UNIQUE,
  "phone" varchar UNIQUE,
  "password_hash" varchar,
  "profile_photo_url" varchar,
  "last_login_at" timestamp,
  "created_at" timestamp,
  "updated_at" timestamp
);

CREATE TABLE "driver_profiles" (
  "id" uuid PRIMARY KEY,
  "user_id" uuid,
  "status" driver_status,
  "vehicle_type" vehicle_type,
  "document_number" varchar,
  "license_number" varchar,
  "is_verified" boolean,
  "current_lat" decimal,
  "current_lng" decimal,
  "created_at" timestamp,
  "updated_at" timestamp
);

CREATE TABLE "vehicles" (
  "id" uuid PRIMARY KEY,
  "driver_profile_id" uuid,
  "vehicle_type" vehicle_type,
  "brand" varchar,
  "model" varchar,
  "plate" varchar,
  "color" varchar,
  "is_active" boolean,
  "created_at" timestamp,
  "updated_at" timestamp
);

CREATE TABLE "user_addresses" (
  "id" uuid PRIMARY KEY,
  "user_id" uuid,
  "type" address_type,
  "alias" varchar,
  "address_line" varchar,
  "latitude" decimal,
  "longitude" decimal,
  "additional_notes" text,
  "is_default" boolean,
  "created_at" timestamp,
  "updated_at" timestamp
);

CREATE TABLE "services" (
  "id" uuid PRIMARY KEY,
  "customer_id" uuid,
  "driver_id" uuid,
  "service_type" service_type,
  "status" service_status,
  "pickup_address" varchar,
  "pickup_lat" decimal,
  "pickup_lng" decimal,
  "destination_address" varchar,
  "destination_lat" decimal,
  "destination_lng" decimal,
  "reference_notes" text,
  "estimated_price" decimal,
  "final_price" decimal,
  "payment_method" payment_method,
  "accepted_at" timestamp,
  "started_at" timestamp,
  "completed_at" timestamp,
  "cancelled_at" timestamp,
  "created_at" timestamp,
  "updated_at" timestamp
);

CREATE TABLE "service_status_history" (
  "id" uuid PRIMARY KEY,
  "service_id" uuid,
  "previous_status" service_status,
  "new_status" service_status,
  "changed_by_user_id" uuid,
  "notes" text,
  "created_at" timestamp
);

CREATE TABLE "driver_wallets" (
  "id" uuid PRIMARY KEY,
  "driver_profile_id" uuid,
  "balance" decimal,
  "created_at" timestamp,
  "updated_at" timestamp
);

CREATE TABLE "wallet_transactions" (
  "id" uuid PRIMARY KEY,
  "wallet_id" uuid,
  "type" wallet_transaction_type,
  "amount" decimal,
  "previous_balance" decimal,
  "new_balance" decimal,
  "description" text,
  "created_by_user_id" uuid,
  "created_at" timestamp
);

CREATE TABLE "driver_recharges" (
  "id" uuid PRIMARY KEY,
  "driver_profile_id" uuid,
  "amount" decimal,
  "payment_reference" varchar,
  "receipt_file_url" varchar,
  "status" recharge_status,
  "admin_notes" text,
  "reviewed_by_user_id" uuid,
  "reviewed_at" timestamp,
  "created_at" timestamp,
  "updated_at" timestamp
);

CREATE TABLE "service_commissions" (
  "id" uuid PRIMARY KEY,
  "service_id" uuid,
  "driver_profile_id" uuid,
  "commission_amount" decimal,
  "is_discounted" boolean,
  "discounted_at" timestamp,
  "created_at" timestamp
);

CREATE TABLE "service_location_history" (
  "id" uuid PRIMARY KEY,
  "service_id" uuid,
  "user_id" uuid,
  "tracking_type" location_tracking_type,
  "latitude" decimal,
  "longitude" decimal,
  "accuracy" decimal,
  "speed" decimal,
  "heading" decimal,
  "recorded_at" timestamp
);

CREATE TABLE "user_devices" (
  "id" uuid PRIMARY KEY,
  "user_id" uuid,
  "platform" device_platform,
  "status" device_status,
  "device_name" varchar,
  "device_model" varchar,
  "app_version" varchar,
  "os_version" varchar,
  "firebase_token" varchar,
  "ip_address" varchar,
  "last_seen_at" timestamp,
  "created_at" timestamp,
  "updated_at" timestamp
);

CREATE TABLE "notifications" (
  "id" uuid PRIMARY KEY,
  "user_id" uuid,
  "type" notification_type,
  "channel" notification_channel,
  "status" notification_status,
  "title" varchar,
  "body" text,
  "data" json,
  "sent_at" timestamp,
  "read_at" timestamp,
  "created_at" timestamp
);

CREATE TABLE "support_tickets" (
  "id" uuid PRIMARY KEY,
  "user_id" uuid,
  "service_id" uuid,
  "status" support_ticket_status,
  "priority" support_ticket_priority,
  "subject" varchar,
  "description" text,
  "assigned_admin_id" uuid,
  "resolved_at" timestamp,
  "created_at" timestamp,
  "updated_at" timestamp
);

CREATE TABLE "support_messages" (
  "id" uuid PRIMARY KEY,
  "ticket_id" uuid,
  "sender_user_id" uuid,
  "sender_type" support_message_sender_type,
  "message" text,
  "created_at" timestamp
);

CREATE TABLE "service_ratings" (
  "id" uuid PRIMARY KEY,
  "service_id" uuid,
  "from_user_id" uuid,
  "to_user_id" uuid,
  "rating" int,
  "comment" text,
  "created_at" timestamp
);

CREATE TABLE "driver_documents" (
  "id" uuid PRIMARY KEY,
  "driver_profile_id" uuid,
  "type" driver_document_type,
  "file_url" varchar,
  "status" driver_document_status,
  "rejection_reason" text,
  "reviewed_by_user_id" uuid,
  "reviewed_at" timestamp,
  "created_at" timestamp,
  "updated_at" timestamp
);

ALTER TABLE "driver_profiles" ADD FOREIGN KEY ("user_id") REFERENCES "users" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "vehicles" ADD FOREIGN KEY ("driver_profile_id") REFERENCES "driver_profiles" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "user_addresses" ADD FOREIGN KEY ("user_id") REFERENCES "users" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "services" ADD FOREIGN KEY ("customer_id") REFERENCES "users" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "services" ADD FOREIGN KEY ("driver_id") REFERENCES "users" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "service_status_history" ADD FOREIGN KEY ("service_id") REFERENCES "services" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "service_status_history" ADD FOREIGN KEY ("changed_by_user_id") REFERENCES "users" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "driver_wallets" ADD FOREIGN KEY ("driver_profile_id") REFERENCES "driver_profiles" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "wallet_transactions" ADD FOREIGN KEY ("wallet_id") REFERENCES "driver_wallets" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "wallet_transactions" ADD FOREIGN KEY ("created_by_user_id") REFERENCES "users" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "driver_recharges" ADD FOREIGN KEY ("driver_profile_id") REFERENCES "driver_profiles" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "driver_recharges" ADD FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "service_commissions" ADD FOREIGN KEY ("service_id") REFERENCES "services" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "service_commissions" ADD FOREIGN KEY ("driver_profile_id") REFERENCES "driver_profiles" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "service_location_history" ADD FOREIGN KEY ("service_id") REFERENCES "services" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "service_location_history" ADD FOREIGN KEY ("user_id") REFERENCES "users" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "user_devices" ADD FOREIGN KEY ("user_id") REFERENCES "users" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "notifications" ADD FOREIGN KEY ("user_id") REFERENCES "users" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "support_tickets" ADD FOREIGN KEY ("user_id") REFERENCES "users" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "support_tickets" ADD FOREIGN KEY ("service_id") REFERENCES "services" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "support_tickets" ADD FOREIGN KEY ("assigned_admin_id") REFERENCES "users" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "support_messages" ADD FOREIGN KEY ("ticket_id") REFERENCES "support_tickets" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "support_messages" ADD FOREIGN KEY ("sender_user_id") REFERENCES "users" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "service_ratings" ADD FOREIGN KEY ("service_id") REFERENCES "services" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "service_ratings" ADD FOREIGN KEY ("from_user_id") REFERENCES "users" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "service_ratings" ADD FOREIGN KEY ("to_user_id") REFERENCES "users" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "driver_documents" ADD FOREIGN KEY ("driver_profile_id") REFERENCES "driver_profiles" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "driver_documents" ADD FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users" ("id") DEFERRABLE INITIALLY IMMEDIATE;
