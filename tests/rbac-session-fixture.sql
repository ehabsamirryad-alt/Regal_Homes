-- Disposable rows used only to exercise targeted and revoke-others session operations.
INSERT INTO admin_sessions(token_hash,session_id,user_id,expires_at,mfa_verified,device_token_hash,created_at,last_seen,revoked_at)
VALUES
 ('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','synthetic-revoke-target','owner',9999999999999,1,NULL,1000,1000,NULL),
 ('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','synthetic-revoke-other','owner',9999999999999,1,NULL,1000,1000,NULL);

INSERT INTO sentinel_activity(fingerprint,category,severity,title,summary,recommendation,state,source,first_seen,last_seen,occurrences)
VALUES('synthetic-sentinel-finding','test','low','Synthetic lab finding','Disposable finding used only to test the owner review flow.','Verify the resolution endpoint.', 'open','isolated-test',1000,1000,1);
