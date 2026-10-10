-- Stop new claims/arming immediately. Keep the job running for reconciliation and revocation.
UPDATE thesis_commerce.renewal_worker_control SET enabled=false WHERE singleton;
