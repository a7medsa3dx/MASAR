# Employee direct customer registration (development only)

Neither the Edge function switch (`TENANT_EMPLOYEE_DIRECT_CUSTOMER_ENABLED`) nor the draft SQL is enabled by this change. Catalog and registration require the verified employee session and enabled registration in the selected company. They don't depend on the daily-report or campaign settings.

Send JSON via POST and the current employee bearer session. The catalog request is
`{action:"catalog",company_id}`; it returns `applications: [{id,label}]` scoped to that company. An empty list never falls back to the global catalog.

Registration request:
`{action:"register",company_id,request_id,registration_date,customer:{phone,whatsapp_username,is_foreign,notes,apps:[{application_type_id,amount}]}}`.

`registration_date` is the Cairo day shown by the current company context. Create a new UUID `request_id` for a new employee-confirmed registration, and retain that same ID and payload when retrying an unconfirmed result. A confirmed new registration returns 201; an exact retry returns 200 with the existing scoped receipt and `replayed:true`. The receipt includes no contact, note or token. For 409 refresh and reconcile before offering any new submission. Don't retry across a company or session change.

Before enabling, verify the scoped application mapping and the RPC privileges on isolated staging, then run the synthetic catalog/receipt, role, company switching and retry acceptance scenarios. This draft doesn't grant execute to normal or service API roles.
