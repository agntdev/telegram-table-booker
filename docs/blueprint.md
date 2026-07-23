# Telegram Table Booker — Bot specification

**Archetype:** booking

**Voice:** professional and concise — write every user-facing message, button label, error, and empty state in this voice.

A restaurant booking bot that shows real-time available table slots, allows guests to book by date/time/party size, sends confirmation codes with reschedule/cancel buttons, and provides owner access to configure tables, track bookings, and flag no-shows—all without payments.

> This is the complete contract for the bot. Implement EVERY entry point, flow, feature, integration, and edge case below. The completeness review checks the bot against this document after each build pass.

## Primary audience

- Restaurant guests seeking table reservations
- Restaurant owners/staff managing bookings and capacity

## Success criteria

- Guests receive real-time available slots
- Bookings include confirmation codes with inline buttons
- Owners can configure tables/opening hours
- Automated reminders sent 2 hours pre-booking

## Entry points

Every feature must be reachable from the bot's command/button surface (button-first; only /start and /help are slash commands).

- **/start** (command, actor: user, command: /start) — Open main menu with booking options
- **Book Table** (button, actor: user, callback: booking:start) — Initiates booking flow with calendar/time selection
  - inputs: date, time, party size
  - outputs: confirmation code, reschedule button, cancel button
- **Owner Dashboard** (button, actor: owner, callback: owner:dashboard) — Displays today’s capacity, bookings, and configuration options
  - inputs: config changes, no-show flags
  - outputs: capacity summary, booking updates

## Flows

### Guest Booking
_Trigger:_ /start or [Book Table]

1. Show calendar for date selection
2. Display available time slots
3. Select party size
4. Confirm booking details
5. Generate reference code and buttons

_Data touched:_ Booking, Table model

### Reschedule
_Trigger:_ [Reschedule] button

1. Show available slots for new date/time
2. Update booking record
3. Notify owner

_Data touched:_ Booking

### Owner Config
_Trigger:_ [Owner Dashboard]

1. Display opening hours
2. Edit table inventory
3. View capacity summary

_Data touched:_ Restaurant config

## Data entities

Durable data (must survive a restart) uses the toolkit's persistent store, never in-memory maps.

- **Booking** _(retention: persistent)_ — Guest reservations with status tracking
  - fields: guest name (optional), phone (optional), party size, date/time, table assignment, status, reference code
- **Table model** _(retention: persistent)_ — Restaurant table inventory
  - fields: table ID, seat count
- **Restaurant config** _(retention: persistent)_ — Operational settings
  - fields: timezone, opening hours, sitting duration, operating days

## Integrations

- **Telegram** (required) — Bot API messaging with inline buttons and notifications
Call external APIs against their real contract (correct endpoints, ids, params); credentials from env. Do not fake responses.

## Owner controls

- Configure opening hours and table inventory
- View today’s capacity summary
- Flag bookings as no-show

## Notifications

- Guest reminder 2 hours pre-booking
- Owner alerts for new bookings/cancellations
- Daily capacity summary for owner

## Permissions & privacy

- Guest contact info only visible to owner
- Reference codes limited to alphanumeric 6-char format
- No third-party data sharing

## Edge cases

- No available tables for requested date/time
- Guest reschedules outside configured advance notice
- Invalid date/time format input

## Required tests

- End-to-end booking flow with confirmation and reminder
- Owner capacity summary display
- No-show flagging workflow

## Assumptions

- Restaurant timezone set by owner
- Default 2-hour pre-booking reminder
- Table assignments prevent double-bookings
