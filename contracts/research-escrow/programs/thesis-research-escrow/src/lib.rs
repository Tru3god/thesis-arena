use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

// Preserve the deployed devnet identity; mainnet is an explicit, separate build.
#[cfg(not(feature = "mainnet"))]
declare_id!("AoMXoorC6VgFDZPCKpDw4BCnPVm4Kj2xqbWy3DYNfBJ1");
#[cfg(feature = "mainnet")]
declare_id!("D7VcqrxuqnxZ1NhnpQ3Pz5vGjdrWv8dczJUk6Kb2uAKS");

#[cfg(all(feature = "mainnet", feature = "devnet"))]
compile_error!("mainnet and devnet cannot be enabled together");

pub mod rules;
pub use rules::*;

#[cfg(not(feature = "devnet"))]
pub const USDC_MINT: Pubkey = pubkey!("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
#[cfg(feature = "devnet")]
pub const USDC_MINT: Pubkey = pubkey!("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");

#[program]
pub mod thesis_research_escrow {
    use super::*;

    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        reviewer: Pubkey,
        gateway: Pubkey,
        treasury: Pubkey,
    ) -> Result<()> {
        require!(
            reviewer != Pubkey::default()
                && gateway != Pubkey::default()
                && treasury != Pubkey::default(),
            EscrowError::InvalidAuthority
        );
        ctx.accounts.config.set_inner(Config {
            reviewer,
            gateway,
            treasury,
            mint: ctx.accounts.mint.key(),
            bump: ctx.bumps.config,
        });
        Ok(())
    }

    pub fn fund_bounty(
        ctx: Context<FundBounty>,
        request_id: [u8; 16],
        terms_hash: [u8; 32],
        deadline: i64,
        gross_slots: Vec<u64>,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let escrow = &mut ctx.accounts.escrow;
        escrow.set_inner(Escrow::new(
            ctx.accounts.host.key(),
            &ctx.accounts.config,
            request_id,
            terms_hash,
            deadline,
            gross_slots,
            now,
            ctx.bumps.escrow,
        )?);
        token::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.host_tokens.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.host.to_account_info(),
                },
            ),
            escrow.total,
            6,
        )?;
        emit!(BountyFunded {
            escrow: escrow.key(),
            request_id,
            terms_hash,
            total: escrow.total,
            winners: escrow.slots.len() as u8,
            fee_bps: FEE_BPS
        });
        Ok(())
    }

    // The gateway attests that this wallet belongs to an eligible authenticated THESIS user.
    // The researcher also signs; neither the host nor backend can fabricate their consent.
    pub fn join_bounty(ctx: Context<JoinBounty>, terms_hash: [u8; 32]) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        ctx.accounts
            .escrow
            .join(ctx.accounts.researcher.key(), terms_hash, now)?;
        ctx.accounts.entry.set_inner(Entry {
            escrow: ctx.accounts.escrow.key(),
            researcher: ctx.accounts.researcher.key(),
            submission_hash: [0; 32],
            bump: ctx.bumps.entry,
        });
        emit!(ResearcherJoined {
            escrow: ctx.accounts.escrow.key(),
            researcher: ctx.accounts.researcher.key()
        });
        Ok(())
    }

    pub fn submit_research(ctx: Context<ResearcherEntry>, submission_hash: [u8; 32]) -> Result<()> {
        require!(
            Clock::get()?.unix_timestamp < ctx.accounts.escrow.deadline
                && !ctx.accounts.escrow.cancelled,
            EscrowError::DeadlinePassed
        );
        require!(submission_hash != [0; 32], EscrowError::InvalidSubmission);
        ctx.accounts.entry.submission_hash = submission_hash;
        emit!(ResearchSubmitted {
            escrow: ctx.accounts.escrow.key(),
            researcher: ctx.accounts.researcher.key(),
            submission_hash
        });
        Ok(())
    }

    pub fn propose_award(ctx: Context<ProposeAward>, slot: u8) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        ctx.accounts
            .escrow
            .propose(slot, &ctx.accounts.entry, now)?;
        emit!(AwardProposed {
            escrow: ctx.accounts.escrow.key(),
            slot,
            researcher: ctx.accounts.entry.researcher,
            submission_hash: ctx.accounts.entry.submission_hash
        });
        Ok(())
    }

    pub fn raise_dispute(ctx: Context<ResearcherEntry>, reason_hash: [u8; 32]) -> Result<()> {
        require!(
            reason_hash != [0; 32] && ctx.accounts.entry.submission_hash != [0; 32],
            EscrowError::InvalidSubmission
        );
        ctx.accounts
            .escrow
            .raise_dispute(Clock::get()?.unix_timestamp)?;
        emit!(DisputeRaised {
            escrow: ctx.accounts.escrow.key(),
            researcher: ctx.accounts.researcher.key(),
            reason_hash
        });
        Ok(())
    }

    pub fn review_award(ctx: Context<ReviewAward>, slot: u8, reason_hash: [u8; 32]) -> Result<()> {
        require!(reason_hash != [0; 32], EscrowError::InvalidSubmission);
        ctx.accounts
            .escrow
            .review(slot, Some(&ctx.accounts.entry))?;
        emit!(AwardReviewed {
            escrow: ctx.accounts.escrow.key(),
            slot,
            researcher: ctx.accounts.entry.researcher,
            reason_hash
        });
        Ok(())
    }

    pub fn reject_award(ctx: Context<ReviewPool>, slot: u8, reason_hash: [u8; 32]) -> Result<()> {
        require!(reason_hash != [0; 32], EscrowError::InvalidSubmission);
        ctx.accounts.escrow.review(slot, None)?;
        emit!(AwardReviewed {
            escrow: ctx.accounts.escrow.key(),
            slot,
            researcher: Pubkey::default(),
            reason_hash
        });
        Ok(())
    }

    pub fn resolve_dispute(ctx: Context<ReviewPool>, resolution_hash: [u8; 32]) -> Result<()> {
        require!(resolution_hash != [0; 32], EscrowError::InvalidSubmission);
        require!(ctx.accounts.escrow.disputed, EscrowError::NoDispute);
        ctx.accounts.escrow.disputed = false;
        ctx.accounts.escrow.dispute_resolved = true;
        emit!(DisputeResolved {
            escrow: ctx.accounts.escrow.key(),
            resolution_hash
        });
        Ok(())
    }

    pub fn claim_award(ctx: Context<ClaimAward>, slot: u8) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let escrow = &mut ctx.accounts.escrow;
        let (recipient, reward, fee) = escrow.claim(slot, now)?;
        require_keys_eq!(
            ctx.accounts.recipient.key(),
            recipient,
            EscrowError::WrongRecipient
        );
        let host = escrow.host;
        let request_id = escrow.request_id;
        let bump = [escrow.bump];
        let seeds: &[&[u8]] = &[b"escrow", host.as_ref(), request_id.as_ref(), &bump];
        transfer_from_vault(
            &ctx.accounts.token_program,
            &ctx.accounts.vault,
            &ctx.accounts.mint,
            &ctx.accounts.recipient_tokens,
            escrow.to_account_info(),
            &[seeds],
            reward,
        )?;
        if fee > 0 {
            transfer_from_vault(
                &ctx.accounts.token_program,
                &ctx.accounts.vault,
                &ctx.accounts.mint,
                &ctx.accounts.treasury_tokens,
                escrow.to_account_info(),
                &[seeds],
                fee,
            )?;
        }
        emit!(AwardPaid {
            escrow: escrow.key(),
            slot,
            researcher: recipient,
            reward,
            fee
        });
        Ok(())
    }

    pub fn refund_unawarded(ctx: Context<ReturnFunds>) -> Result<()> {
        let escrow = &mut ctx.accounts.escrow;
        let amount = escrow.refund(Clock::get()?.unix_timestamp)?;
        let host = escrow.host;
        let request_id = escrow.request_id;
        let bump = [escrow.bump];
        let seeds: &[&[u8]] = &[b"escrow", host.as_ref(), request_id.as_ref(), &bump];
        if amount > 0 {
            transfer_from_vault(
                &ctx.accounts.token_program,
                &ctx.accounts.vault,
                &ctx.accounts.mint,
                &ctx.accounts.host_tokens,
                escrow.to_account_info(),
                &[seeds],
                amount,
            )?;
        }
        emit!(FundsRefunded {
            escrow: escrow.key(),
            amount
        });
        Ok(())
    }

    pub fn cancel_before_entries(ctx: Context<CancelBounty>) -> Result<()> {
        let escrow = &mut ctx.accounts.escrow;
        let amount = escrow.cancel(Clock::get()?.unix_timestamp)?;
        let host = escrow.host;
        let request_id = escrow.request_id;
        let bump = [escrow.bump];
        let seeds: &[&[u8]] = &[b"escrow", host.as_ref(), request_id.as_ref(), &bump];
        transfer_from_vault(
            &ctx.accounts.token_program,
            &ctx.accounts.vault,
            &ctx.accounts.mint,
            &ctx.accounts.host_tokens,
            escrow.to_account_info(),
            &[seeds],
            amount,
        )?;
        emit!(BountyCancelled {
            escrow: escrow.key(),
            amount
        });
        Ok(())
    }
}

fn transfer_from_vault<'info>(
    program: &Program<'info, Token>,
    vault: &Account<'info, TokenAccount>,
    mint: &Account<'info, Mint>,
    destination: &Account<'info, TokenAccount>,
    authority: AccountInfo<'info>,
    signer: &[&[&[u8]]],
    amount: u64,
) -> Result<()> {
    token::transfer_checked(
        CpiContext::new_with_signer(
            program.key(),
            TransferChecked {
                from: vault.to_account_info(),
                mint: mint.to_account_info(),
                to: destination.to_account_info(),
                authority,
            },
            signer,
        ),
        amount,
        6,
    )
}

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ EscrowError::InvalidAuthority)]
    pub program: Program<'info, crate::program::ThesisResearchEscrow>,
    #[account(constraint = program_data.upgrade_authority_address == Some(authority.key()) @ EscrowError::InvalidAuthority)]
    pub program_data: Account<'info, ProgramData>,
    #[account(init, payer = authority, space = 8 + Config::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, Config>,
    #[account(address = USDC_MINT, constraint = mint.decimals == 6)]
    pub mint: Account<'info, Mint>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(request_id: [u8;16])]
pub struct FundBounty<'info> {
    #[account(mut)]
    pub host: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(init, payer = host, space = 8 + Escrow::INIT_SPACE, seeds = [b"escrow", host.key().as_ref(), request_id.as_ref()], bump)]
    pub escrow: Box<Account<'info, Escrow>>,
    #[account(address = config.mint, constraint = mint.decimals == 6)]
    pub mint: Account<'info, Mint>,
    #[account(mut, token::mint = mint, token::authority = host)]
    pub host_tokens: Account<'info, TokenAccount>,
    #[account(init, payer = host, seeds = [b"vault", escrow.key().as_ref()], bump, token::mint = mint, token::authority = escrow)]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct JoinBounty<'info> {
    #[account(mut)]
    pub researcher: Signer<'info>,
    #[account(address = escrow.gateway)]
    pub gateway: Signer<'info>,
    #[account(mut, seeds = [b"escrow", escrow.host.as_ref(), escrow.request_id.as_ref()], bump = escrow.bump)]
    pub escrow: Box<Account<'info, Escrow>>,
    #[account(init, payer = researcher, space = 8 + Entry::INIT_SPACE, seeds = [b"entry", escrow.key().as_ref(), researcher.key().as_ref()], bump)]
    pub entry: Account<'info, Entry>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ResearcherEntry<'info> {
    pub researcher: Signer<'info>,
    #[account(mut, seeds = [b"escrow", escrow.host.as_ref(), escrow.request_id.as_ref()], bump = escrow.bump)]
    pub escrow: Box<Account<'info, Escrow>>,
    #[account(mut, seeds = [b"entry", escrow.key().as_ref(), researcher.key().as_ref()], bump = entry.bump, has_one = escrow, has_one = researcher)]
    pub entry: Account<'info, Entry>,
}

#[derive(Accounts)]
pub struct ProposeAward<'info> {
    pub host: Signer<'info>,
    #[account(mut, has_one = host, seeds = [b"escrow", host.key().as_ref(), escrow.request_id.as_ref()], bump = escrow.bump)]
    pub escrow: Box<Account<'info, Escrow>>,
    #[account(seeds = [b"entry", escrow.key().as_ref(), entry.researcher.as_ref()], bump = entry.bump, has_one = escrow)]
    pub entry: Account<'info, Entry>,
}

#[derive(Accounts)]
pub struct ReviewAward<'info> {
    #[account(address = escrow.reviewer)]
    pub reviewer: Signer<'info>,
    #[account(mut, seeds = [b"escrow", escrow.host.as_ref(), escrow.request_id.as_ref()], bump = escrow.bump)]
    pub escrow: Box<Account<'info, Escrow>>,
    #[account(seeds = [b"entry", escrow.key().as_ref(), entry.researcher.as_ref()], bump = entry.bump, has_one = escrow)]
    pub entry: Account<'info, Entry>,
}
#[derive(Accounts)]
pub struct ReviewPool<'info> {
    #[account(address = escrow.reviewer)]
    pub reviewer: Signer<'info>,
    #[account(mut, seeds = [b"escrow", escrow.host.as_ref(), escrow.request_id.as_ref()], bump = escrow.bump)]
    pub escrow: Box<Account<'info, Escrow>>,
}

#[derive(Accounts)]
pub struct ClaimAward<'info> {
    #[account(mut, seeds = [b"escrow", escrow.host.as_ref(), escrow.request_id.as_ref()], bump = escrow.bump)]
    pub escrow: Box<Account<'info, Escrow>>,
    #[account(mut, seeds = [b"vault", escrow.key().as_ref()], bump, token::authority = escrow, token::mint = mint)]
    pub vault: Account<'info, TokenAccount>,
    #[account(address = escrow.mint, constraint = mint.decimals == 6)]
    pub mint: Account<'info, Mint>,
    /// CHECK: Matched to the fixed awarded recipient in claim_award before any transfer.
    pub recipient: UncheckedAccount<'info>,
    #[account(mut, token::mint = mint, token::authority = recipient)]
    pub recipient_tokens: Account<'info, TokenAccount>,
    /// CHECK: Immutable treasury copied from the upgrade-authority-initialized config.
    #[account(address = escrow.treasury)]
    pub treasury: UncheckedAccount<'info>,
    #[account(mut, token::mint = mint, token::authority = treasury)]
    pub treasury_tokens: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}
#[derive(Accounts)]
pub struct ReturnFunds<'info> {
    #[account(mut, seeds = [b"escrow", escrow.host.as_ref(), escrow.request_id.as_ref()], bump = escrow.bump)]
    pub escrow: Box<Account<'info, Escrow>>,
    #[account(mut, seeds = [b"vault", escrow.key().as_ref()], bump, token::authority = escrow, token::mint = mint)]
    pub vault: Account<'info, TokenAccount>,
    #[account(address = escrow.mint, constraint = mint.decimals == 6)]
    pub mint: Account<'info, Mint>,
    /// CHECK: Only the recorded host can receive an unawarded refund.
    #[account(address = escrow.host)]
    pub host: UncheckedAccount<'info>,
    #[account(mut, token::mint = mint, token::authority = host)]
    pub host_tokens: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}
#[derive(Accounts)]
pub struct CancelBounty<'info> {
    pub host: Signer<'info>,
    #[account(mut, has_one = host, seeds = [b"escrow", host.key().as_ref(), escrow.request_id.as_ref()], bump = escrow.bump)]
    pub escrow: Box<Account<'info, Escrow>>,
    #[account(mut, seeds = [b"vault", escrow.key().as_ref()], bump, token::authority = escrow, token::mint = mint)]
    pub vault: Account<'info, TokenAccount>,
    #[account(address = escrow.mint, constraint = mint.decimals == 6)]
    pub mint: Account<'info, Mint>,
    #[account(mut, token::mint = mint, token::authority = host)]
    pub host_tokens: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub reviewer: Pubkey,
    pub gateway: Pubkey,
    pub treasury: Pubkey,
    pub mint: Pubkey,
    pub bump: u8,
}
#[account]
#[derive(InitSpace)]
pub struct Entry {
    pub escrow: Pubkey,
    pub researcher: Pubkey,
    pub submission_hash: [u8; 32],
    pub bump: u8,
}
#[event]
pub struct BountyFunded {
    pub escrow: Pubkey,
    pub request_id: [u8; 16],
    pub terms_hash: [u8; 32],
    pub total: u64,
    pub winners: u8,
    pub fee_bps: u16,
}
#[event]
pub struct ResearcherJoined {
    pub escrow: Pubkey,
    pub researcher: Pubkey,
}
#[event]
pub struct ResearchSubmitted {
    pub escrow: Pubkey,
    pub researcher: Pubkey,
    pub submission_hash: [u8; 32],
}
#[event]
pub struct AwardProposed {
    pub escrow: Pubkey,
    pub slot: u8,
    pub researcher: Pubkey,
    pub submission_hash: [u8; 32],
}
#[event]
pub struct DisputeRaised {
    pub escrow: Pubkey,
    pub researcher: Pubkey,
    pub reason_hash: [u8; 32],
}
#[event]
pub struct AwardReviewed {
    pub escrow: Pubkey,
    pub slot: u8,
    pub researcher: Pubkey,
    pub reason_hash: [u8; 32],
}
#[event]
pub struct DisputeResolved {
    pub escrow: Pubkey,
    pub resolution_hash: [u8; 32],
}
#[event]
pub struct AwardPaid {
    pub escrow: Pubkey,
    pub slot: u8,
    pub researcher: Pubkey,
    pub reward: u64,
    pub fee: u64,
}
#[event]
pub struct FundsRefunded {
    pub escrow: Pubkey,
    pub amount: u64,
}
#[event]
pub struct BountyCancelled {
    pub escrow: Pubkey,
    pub amount: u64,
}

#[error_code]
pub enum EscrowError {
    #[msg("Invalid escrow authority")]
    InvalidAuthority,
    #[msg("Invalid budget or winner allocation")]
    InvalidAllocation,
    #[msg("Invalid deadline")]
    InvalidDeadline,
    #[msg("Research deadline has passed")]
    DeadlinePassed,
    #[msg("Review has not started or has ended")]
    OutsideReview,
    #[msg("The requester or platform authority cannot win")]
    IneligibleResearcher,
    #[msg("Terms do not match the funded request")]
    TermsMismatch,
    #[msg("Invalid submission or evidence hash")]
    InvalidSubmission,
    #[msg("Invalid reward slot")]
    InvalidSlot,
    #[msg("This slot is already assigned or settled")]
    SlotUnavailable,
    #[msg("A researcher cannot win multiple slots")]
    DuplicateWinner,
    #[msg("A dispute holds these funds")]
    Disputed,
    #[msg("No active dispute")]
    NoDispute,
    #[msg("The appeal window is closed")]
    AppealClosed,
    #[msg("The settlement window has not opened")]
    SettlementTooEarly,
    #[msg("This refund was already processed")]
    AlreadyRefunded,
    #[msg("This bounty cannot be cancelled after researchers join")]
    CannotCancel,
    #[msg("The bounty was cancelled")]
    Cancelled,
    #[msg("The payout recipient does not match the award")]
    WrongRecipient,
    #[msg("Arithmetic overflow")]
    Overflow,
}
