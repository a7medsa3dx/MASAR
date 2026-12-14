# First company invitation (development only)

Use a separately authenticated Supabase client whose session does not enter
the main dashboard client. A bearer session from Auth is required; the
endpoint does not take a password, create an Auth user, return an access or
refresh token, or enable any dashboard. Send `{action:"accept_first",token}`
only after explicit confirmation. The token is hashed before the database
call. Expired, used, unknown, wrong-email and ineligible invitations share a
generic unavailable response after authentication. Suspended or historical
membership is not a first membership. After success, sign in normally.

Both invite gates default off. The draft wrapper grants no execution to any
API role; separately verify the stable Auth email mapping, host Auth
verification and required grants in isolated staging before enabling.
