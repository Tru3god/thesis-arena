use super::*;
#[cfg(not(feature = "mainnet"))]
pub const FEE_BPS: u16 = 200;
#[cfg(feature = "mainnet")]
pub const FEE_BPS: u16 = 100;
#[cfg(feature = "mainnet")]
pub const BOUNTY_FEE_CAP: u64 = 100_000; // 0.10 USDC, shared across every slot.
pub const REVIEW_SECONDS: i64 = 14 * 86400;
pub const APPEAL_SECONDS: i64 = 7 * 86400;
pub const MAX_BUDGET: u64 = 1_000_000_000_000;
pub const UNASSIGNED: u8 = 0;
pub const PROPOSED: u8 = 1;
pub const PAID: u8 = 2;
pub const REFUNDED: u8 = 3;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, InitSpace)]
pub struct RewardSlot {
    pub gross: u64,
    pub state: u8,
    pub researcher: Pubkey,
    pub submission_hash: [u8; 32],
}
#[account]
#[derive(InitSpace)]
pub struct Escrow {
    pub host: Pubkey,
    pub reviewer: Pubkey,
    pub gateway: Pubkey,
    pub treasury: Pubkey,
    pub mint: Pubkey,
    pub request_id: [u8; 16],
    pub terms_hash: [u8; 32],
    pub deadline: i64,
    pub review_until: i64,
    pub settle_after: i64,
    pub fee_bps: u16,
    pub total: u64,
    pub remaining: u64,
    pub entries: u32,
    pub disputed: bool,
    pub dispute_resolved: bool,
    pub refunded: bool,
    pub cancelled: bool,
    pub bump: u8,
    #[max_len(50)]
    pub slots: Vec<RewardSlot>,
}
impl Escrow {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        host: Pubkey,
        config: &Config,
        request_id: [u8; 16],
        terms_hash: [u8; 32],
        deadline: i64,
        amounts: Vec<u64>,
        now: i64,
        bump: u8,
    ) -> Result<Self> {
        require!(
            host != config.reviewer && host != config.gateway && host != config.treasury,
            EscrowError::InvalidAuthority
        );
        require!(
            terms_hash != [0; 32] && request_id != [0; 16],
            EscrowError::TermsMismatch
        );
        require!(
            !amounts.is_empty() && amounts.len() <= 50 && amounts.iter().all(|amount| *amount > 0),
            EscrowError::InvalidAllocation
        );
        let total = amounts
            .iter()
            .try_fold(0u64, |total, amount| total.checked_add(*amount))
            .ok_or(EscrowError::Overflow)?;
        require!(
            (1_000_000..=MAX_BUDGET).contains(&total),
            EscrowError::InvalidAllocation
        );
        require!(
            deadline > now
                && deadline
                    <= now
                        .checked_add(2 * 366 * 86400)
                        .ok_or(EscrowError::Overflow)?,
            EscrowError::InvalidDeadline
        );
        let review_until = deadline
            .checked_add(REVIEW_SECONDS)
            .ok_or(EscrowError::Overflow)?;
        let settle_after = review_until
            .checked_add(APPEAL_SECONDS)
            .ok_or(EscrowError::Overflow)?;
        Ok(Self {
            host,
            reviewer: config.reviewer,
            gateway: config.gateway,
            treasury: config.treasury,
            mint: config.mint,
            request_id,
            terms_hash,
            deadline,
            review_until,
            settle_after,
            fee_bps: FEE_BPS,
            total,
            remaining: total,
            entries: 0,
            disputed: false,
            dispute_resolved: false,
            refunded: false,
            cancelled: false,
            bump,
            slots: amounts
                .into_iter()
                .map(|gross| RewardSlot {
                    gross,
                    state: UNASSIGNED,
                    researcher: Pubkey::default(),
                    submission_hash: [0; 32],
                })
                .collect(),
        })
    }
    pub fn join(&mut self, researcher: Pubkey, terms: [u8; 32], now: i64) -> Result<()> {
        require!(!self.cancelled, EscrowError::Cancelled);
        require!(now < self.deadline, EscrowError::DeadlinePassed);
        self.check_researcher(researcher)?;
        require!(terms == self.terms_hash, EscrowError::TermsMismatch);
        self.entries = self.entries.checked_add(1).ok_or(EscrowError::Overflow)?;
        Ok(())
    }
    fn check_researcher(&self, researcher: Pubkey) -> Result<()> {
        require!(
            researcher != Pubkey::default()
                && researcher != self.host
                && researcher != self.reviewer
                && researcher != self.gateway
                && researcher != self.treasury,
            EscrowError::IneligibleResearcher
        );
        Ok(())
    }
    fn set_award(&mut self, index: u8, entry: Option<&Entry>) -> Result<()> {
        let i = usize::from(index);
        let current = self.slots.get(i).ok_or(EscrowError::InvalidSlot)?;
        require!(
            current.state == UNASSIGNED || current.state == PROPOSED,
            EscrowError::SlotUnavailable
        );
        if let Some(entry) = entry {
            self.check_researcher(entry.researcher)?;
            require!(
                entry.submission_hash != [0; 32],
                EscrowError::InvalidSubmission
            );
            require!(
                !self.slots.iter().enumerate().any(|(other, slot)| other != i
                    && (slot.state == PROPOSED || slot.state == PAID)
                    && slot.researcher == entry.researcher),
                EscrowError::DuplicateWinner
            );
        }
        let current = &mut self.slots[i];
        match entry {
            Some(entry) => {
                current.state = PROPOSED;
                current.researcher = entry.researcher;
                current.submission_hash = entry.submission_hash;
            }
            None => {
                current.state = UNASSIGNED;
                current.researcher = Pubkey::default();
                current.submission_hash = [0; 32];
            }
        }
        Ok(())
    }
    pub fn propose(&mut self, index: u8, entry: &Entry, now: i64) -> Result<()> {
        require!(!self.cancelled, EscrowError::Cancelled);
        require!(!self.disputed, EscrowError::Disputed);
        require!(
            !self.dispute_resolved && now >= self.deadline && now < self.review_until,
            EscrowError::OutsideReview
        );
        self.set_award(index, Some(entry))
    }
    pub fn raise_dispute(&mut self, now: i64) -> Result<()> {
        require!(!self.cancelled, EscrowError::Cancelled);
        require!(
            !self.dispute_resolved && now >= self.review_until && now < self.settle_after,
            EscrowError::AppealClosed
        );
        self.disputed = true;
        Ok(())
    }
    pub fn review(&mut self, index: u8, entry: Option<&Entry>) -> Result<()> {
        require!(self.disputed, EscrowError::NoDispute);
        self.set_award(index, entry)
    }
    fn settlement_ready(&self, now: i64) -> Result<()> {
        require!(!self.cancelled, EscrowError::Cancelled);
        require!(!self.disputed, EscrowError::Disputed);
        require!(now >= self.settle_after, EscrowError::SettlementTooEarly);
        Ok(())
    }
    pub fn claim(&mut self, index: u8, now: i64) -> Result<(Pubkey, u64, u64)> {
        self.settlement_ready(now)?;
        let current = self
            .slots
            .get(usize::from(index))
            .ok_or(EscrowError::InvalidSlot)?;
        require!(current.state == PROPOSED, EscrowError::SlotUnavailable);
        let percentage_fee = current
            .gross
            .checked_mul(u64::from(self.fee_bps))
            .ok_or(EscrowError::Overflow)?
            / 10_000;
        #[cfg(not(feature = "mainnet"))]
        let fee = percentage_fee;
        // Reserve a proportional share of the bounty-wide cap for every funded
        // slot. Unawarded shares are never charged or reassigned. Flooring to
        // USDC micro-units can leave dust below the cap, never above it.
        #[cfg(feature = "mainnet")]
        let fee = percentage_fee.min(
            current
                .gross
                .checked_mul(BOUNTY_FEE_CAP)
                .ok_or(EscrowError::Overflow)?
                / self.total,
        );
        let gross = current.gross;
        let recipient = current.researcher;
        let remaining = self
            .remaining
            .checked_sub(gross)
            .ok_or(EscrowError::Overflow)?;
        self.slots[usize::from(index)].state = PAID;
        self.remaining = remaining;
        Ok((recipient, gross - fee, fee))
    }
    pub fn refund(&mut self, now: i64) -> Result<u64> {
        self.settlement_ready(now)?;
        require!(!self.refunded, EscrowError::AlreadyRefunded);
        let refund = self
            .slots
            .iter()
            .filter(|slot| slot.state == UNASSIGNED)
            .try_fold(0u64, |total, slot| total.checked_add(slot.gross))
            .ok_or(EscrowError::Overflow)?;
        let remaining = self
            .remaining
            .checked_sub(refund)
            .ok_or(EscrowError::Overflow)?;
        for slot in &mut self.slots {
            if slot.state == UNASSIGNED {
                slot.state = REFUNDED;
            }
        }
        self.refunded = true;
        self.remaining = remaining;
        Ok(refund)
    }
    pub fn cancel(&mut self, now: i64) -> Result<u64> {
        require!(
            !self.cancelled
                && !self.refunded
                && self.entries == 0
                && now < self.deadline
                && !self.disputed,
            EscrowError::CannotCancel
        );
        require!(
            self.slots.iter().all(|slot| slot.state == UNASSIGNED),
            EscrowError::CannotCancel
        );
        self.cancelled = true;
        self.refunded = true;
        let amount = self.remaining;
        self.remaining = 0;
        for slot in &mut self.slots {
            slot.state = REFUNDED;
        }
        Ok(amount)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn config() -> Config {
        Config {
            reviewer: Pubkey::new_unique(),
            gateway: Pubkey::new_unique(),
            treasury: Pubkey::new_unique(),
            mint: USDC_MINT,
            bump: 1,
        }
    }
    fn pool(amounts: Vec<u64>) -> Escrow {
        Escrow::new(
            Pubkey::new_unique(),
            &config(),
            [1; 16],
            [2; 32],
            1000,
            amounts,
            100,
            1,
        )
        .unwrap()
    }
    fn entry() -> Entry {
        Entry {
            escrow: Pubkey::new_unique(),
            researcher: Pubkey::new_unique(),
            submission_hash: [3; 32],
            bump: 1,
        }
    }
    #[test]
    fn network_fee_and_partial_refund() {
        let mut pool = pool(vec![50_000_000, 50_000_000]);
        let entry = entry();
        pool.join(entry.researcher, [2; 32], 500).unwrap();
        pool.propose(0, &entry, 1000).unwrap();
        let (_, reward, fee) = pool.claim(0, pool.settle_after).unwrap();
        #[cfg(not(feature = "mainnet"))]
        assert_eq!((reward, fee), (49_000_000, 1_000_000));
        #[cfg(feature = "mainnet")]
        assert_eq!((reward, fee), (49_950_000, 50_000));
        let refund = pool.refund(pool.settle_after).unwrap();
        assert_eq!(refund, 50_000_000);
        assert_eq!(reward + fee + refund, pool.total);
        assert_eq!(pool.remaining, 0);
    }
    #[cfg(feature = "mainnet")]
    #[test]
    fn mainnet_cap_boundaries_and_order_independence() {
        for (gross, fee) in [
            (1_000_000, 10_000),
            (5_000_000, 50_000),
            (9_999_999, 99_999),
            (10_000_000, 100_000),
            (10_000_001, 100_000),
            (MAX_BUDGET, 100_000),
        ] {
            let mut p = pool(vec![gross]);
            p.propose(0, &entry(), 1000).unwrap();
            let (_, reward, actual) = p.claim(0, p.settle_after).unwrap();
            assert_eq!(actual, fee);
            assert_eq!(reward + actual, gross);
        }
        for count in 1..=50u64 {
            let total = 100_000_003u64;
            let amounts: Vec<u64> = (0..count)
                .map(|i| total / count + u64::from(i < total % count))
                .collect();
            let mut forward = pool(amounts.clone());
            let mut reverse = pool(amounts);
            for i in 0..count {
                let e = entry();
                forward.propose(i as u8, &e, 1000).unwrap();
                reverse.propose(i as u8, &e, 1000).unwrap();
            }
            let mut fees = 0;
            let mut reverse_fees = vec![0; count as usize];
            let mut forward_fees = vec![0; count as usize];
            for i in 0..count {
                let a = forward.claim(i as u8, forward.settle_after).unwrap();
                let b = reverse
                    .claim((count - 1 - i) as u8, reverse.settle_after)
                    .unwrap();
                fees += a.2;
                forward_fees[i as usize] = a.2;
                reverse_fees[(count - 1 - i) as usize] = b.2;
                assert!(a.2 <= forward.slots[i as usize].gross / 100);
                assert!(b.2 <= reverse.slots[(count - 1 - i) as usize].gross / 100);
            }
            assert_eq!(forward_fees, reverse_fees);
            assert!(fees <= BOUNTY_FEE_CAP);
            assert_eq!(forward.remaining, 0);
            assert_eq!(reverse.remaining, 0);
        }
    }
    #[test]
    fn every_micro_unit_is_conserved_for_all_winner_counts() {
        for count in 1..=50 {
            let gross = 100_000_003u64;
            let amounts: Vec<u64> = (0..count)
                .map(|i| gross / count + u64::from(i < gross % count))
                .collect();
            let mut pool = pool(amounts);
            let mut total = 0;
            for slot in 0..count / 2 {
                let e = entry();
                pool.propose(slot as u8, &e, 1000).unwrap();
                let (_, reward, fee) = pool.claim(slot as u8, pool.settle_after).unwrap();
                total += reward + fee;
            }
            total += pool.refund(pool.settle_after).unwrap();
            assert_eq!(total, gross);
            assert_eq!(pool.remaining, 0);
        }
    }
    #[test]
    fn no_fee_when_no_awards() {
        let mut pool = pool(vec![1_000_001]);
        assert_eq!(pool.refund(pool.settle_after).unwrap(), 1_000_001);
    }
    #[test]
    fn repeated_claim_and_refund_are_rejected() {
        let mut pool = pool(vec![1_000_000]);
        pool.propose(0, &entry(), 1000).unwrap();
        pool.claim(0, pool.settle_after).unwrap();
        assert!(pool.claim(0, pool.settle_after).is_err());
        pool.refund(pool.settle_after).unwrap();
        assert!(pool.refund(pool.settle_after).is_err());
    }
    #[test]
    fn slot_bounds_and_duplicate_researchers_are_rejected() {
        let mut pool = pool(vec![1_000_000, 1_000_000]);
        let e = entry();
        pool.propose(0, &e, 1000).unwrap();
        assert!(pool.propose(1, &e, 1000).is_err());
        assert!(pool.propose(2, &e, 1000).is_err());
        assert!(pool.claim(50, pool.settle_after).is_err());
    }
    #[test]
    fn hostile_pool_parameters_are_rejected() {
        let config = config();
        for amounts in [
            vec![],
            vec![1_000_000; 51],
            vec![0, 1_000_000],
            vec![MAX_BUDGET + 1],
            vec![1],
            vec![u64::MAX, 1],
        ] {
            assert!(Escrow::new(
                Pubkey::new_unique(),
                &config,
                [1; 16],
                [2; 32],
                1000,
                amounts,
                100,
                1
            )
            .is_err());
        }
        for deadline in [100, -1, i64::MAX] {
            assert!(Escrow::new(
                Pubkey::new_unique(),
                &config,
                [1; 16],
                [2; 32],
                deadline,
                vec![1_000_000],
                100,
                1
            )
            .is_err());
        }
    }
    #[test]
    fn host_and_platform_cannot_win_or_join() {
        let mut pool = pool(vec![1_000_000]);
        for researcher in [
            pool.host,
            pool.reviewer,
            pool.gateway,
            pool.treasury,
            Pubkey::default(),
        ] {
            assert!(pool.join(researcher, [2; 32], 500).is_err());
            let mut e = entry();
            e.researcher = researcher;
            assert!(pool.propose(0, &e, 1000).is_err());
        }
    }
    #[test]
    fn joining_requires_exact_terms_and_future_deadline() {
        let mut pool = pool(vec![1_000_000]);
        assert!(pool.join(Pubkey::new_unique(), [1; 32], 500).is_err());
        assert!(pool.join(Pubkey::new_unique(), [2; 32], 1000).is_err());
    }
    #[test]
    fn cancellation_stops_at_the_first_committed_entry() {
        let mut pool = pool(vec![1_000_000]);
        pool.join(Pubkey::new_unique(), [2; 32], 500).unwrap();
        assert!(pool.cancel(500).is_err());
        let mut empty = super::tests::pool(vec![1_000_000]);
        assert_eq!(empty.cancel(500).unwrap(), 1_000_000);
        assert!(empty.cancel(500).is_err());
        assert!(empty.join(Pubkey::new_unique(), [2; 32], 500).is_err());
    }
    #[test]
    fn host_cannot_review_outside_the_fixed_window() {
        let mut pool = pool(vec![1_000_000]);
        assert!(pool.propose(0, &entry(), 999).is_err());
        assert!(pool.propose(0, &entry(), pool.review_until).is_err());
    }
    #[test]
    fn no_payment_or_refund_before_appeals_close() {
        let mut pool = pool(vec![1_000_000]);
        pool.propose(0, &entry(), 1000).unwrap();
        assert!(pool.claim(0, pool.settle_after - 1).is_err());
        assert!(pool.refund(pool.settle_after - 1).is_err());
    }
    #[test]
    fn dispute_holds_every_slot_and_unused_funds() {
        let mut pool = pool(vec![1_000_000, 1_000_000]);
        pool.propose(0, &entry(), 1000).unwrap();
        pool.raise_dispute(pool.review_until).unwrap();
        assert!(pool.claim(0, pool.settle_after).is_err());
        assert!(pool.refund(pool.settle_after).is_err());
        assert!(pool.propose(1, &entry(), 1000).is_err());
        pool.review(0, None).unwrap();
        pool.review(1, Some(&entry())).unwrap();
        pool.disputed = false;
        pool.dispute_resolved = true;
        assert!(pool.propose(0, &entry(), 1000).is_err());
        assert!(pool.raise_dispute(1001).is_err());
        let (_, reward, fee) = pool.claim(1, pool.settle_after).unwrap();
        let refund = pool.refund(pool.settle_after).unwrap();
        assert_eq!(reward + fee + refund, pool.total);
    }
    #[test]
    fn reviewer_cannot_edit_without_an_active_dispute() {
        let mut pool = pool(vec![1_000_000]);
        assert!(pool.review(0, Some(&entry())).is_err());
    }
    #[test]
    fn disputed_changes_cannot_reuse_a_winner_or_pay_the_host() {
        let mut pool = pool(vec![1_000_000, 1_000_000]);
        pool.raise_dispute(pool.review_until).unwrap();
        let e = entry();
        pool.review(0, Some(&e)).unwrap();
        assert!(pool.review(1, Some(&e)).is_err());
        let mut host_entry = entry();
        host_entry.researcher = pool.host;
        assert!(pool.review(1, Some(&host_entry)).is_err());
    }
    #[test]
    fn submissions_and_appeal_windows_are_validated() {
        let mut pool = pool(vec![1_000_000]);
        let mut e = entry();
        e.submission_hash = [0; 32];
        assert!(pool.propose(0, &e, 1000).is_err());
        assert!(pool.raise_dispute(999).is_err());
        assert!(pool.raise_dispute(pool.review_until - 1).is_err());
        assert!(pool.raise_dispute(pool.settle_after).is_err());
    }
}
