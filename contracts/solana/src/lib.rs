use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

// LOCAL VALIDATOR ID ONLY. Replace with a fresh reviewed deployment ID before devnet/mainnet.
declare_id!("GmaDrppBC7P5ARKV8g3djiwP89vz1jLK23V2GBjuAEGB");
const MAX_ATOMIC: u64 = 9_007_199_254_740_991;
const MAX_QUOTE_SECONDS: i64 = 900;

#[program]
pub mod thesis_escrow {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>, quote_authority: Pubkey, treasury: Pubkey, chain_domain: [u8; 32]) -> Result<()> {
        require!(quote_authority != Pubkey::default() && treasury != Pubkey::default() && chain_domain != [0; 32], EscrowError::InvalidIdentity);
        require_eq!(ctx.accounts.mint.decimals, 6, EscrowError::InvalidMint);
        let config = &mut ctx.accounts.config;
        config.quote_authority = quote_authority;
        config.treasury = treasury;
        config.mint = ctx.accounts.mint.key();
        config.chain_domain = chain_domain;
        config.bump = ctx.bumps.config;
        Ok(())
    }

    // Both quote authority and payer sign the entire transaction, including these accounts/args.
    pub fn purchase(ctx: Context<Purchase>, order: PurchaseOrder) -> Result<()> {
        let clock = Clock::get()?;
        validate_order(&order, clock.unix_timestamp)?;
        require!(ctx.accounts.creator.key() != Pubkey::default() && ctx.accounts.creator.key() != ctx.accounts.payer.key(), EscrowError::InvalidIdentity);
        token::transfer_checked(CpiContext::new(ctx.accounts.token_program.to_account_info(), TransferChecked {
            from: ctx.accounts.payer_source.to_account_info(),
            mint: ctx.accounts.mint.to_account_info(),
            to: ctx.accounts.vault.to_account_info(),
            authority: ctx.accounts.payer.to_account_info(),
        }), order.gross_atomic, 6)?;
        ctx.accounts.vault.reload()?;
        require_eq!(ctx.accounts.vault.amount, order.gross_atomic, EscrowError::InvalidTransfer);
        let receipt = &mut ctx.accounts.receipt;
        receipt.config = ctx.accounts.config.key();
        receipt.payer = ctx.accounts.payer.key();
        receipt.creator = ctx.accounts.creator.key();
        receipt.treasury = ctx.accounts.config.treasury;
        receipt.mint = ctx.accounts.mint.key();
        receipt.buyer_commitment = order.buyer_commitment;
        receipt.edition_commitment = order.edition_commitment;
        receipt.offer_commitment = order.offer_commitment;
        receipt.order_nonce = order.order_nonce;
        receipt.gross_atomic = order.gross_atomic;
        receipt.platform_atomic = order.gross_atomic / 10;
        receipt.creator_atomic = order.gross_atomic - receipt.platform_atomic;
        receipt.purchased_at = clock.unix_timestamp;
        receipt.expires_at = order.expires_at;
        receipt.purchase_slot = clock.slot;
        receipt.creator_claimed = false;
        receipt.platform_claimed = false;
        receipt.bump = ctx.bumps.receipt;
        receipt.vault_bump = ctx.bumps.vault;
        Ok(())
    }

    pub fn claim_creator(ctx: Context<Claim>) -> Result<()> {
        require_keys_eq!(ctx.accounts.beneficiary.key(), ctx.accounts.receipt.creator, EscrowError::WrongBeneficiary);
        require!(!ctx.accounts.receipt.creator_claimed, EscrowError::AlreadyClaimed);
        let amount = ctx.accounts.receipt.creator_atomic;
        ctx.accounts.receipt.creator_claimed = true;
        transfer_claim(&ctx, amount)
    }

    pub fn claim_platform(ctx: Context<Claim>) -> Result<()> {
        require_keys_eq!(ctx.accounts.beneficiary.key(), ctx.accounts.receipt.treasury, EscrowError::WrongBeneficiary);
        require!(!ctx.accounts.receipt.platform_claimed, EscrowError::AlreadyClaimed);
        let amount = ctx.accounts.receipt.platform_atomic;
        ctx.accounts.receipt.platform_claimed = true;
        transfer_claim(&ctx, amount)
    }
}

fn validate_order(order: &PurchaseOrder, now: i64) -> Result<()> {
    require!(order.gross_atomic > 0 && order.gross_atomic <= MAX_ATOMIC, EscrowError::InvalidAmount);
    require!(order.expires_at > now && order.expires_at <= now.checked_add(MAX_QUOTE_SECONDS).ok_or(EscrowError::ExpiredQuote)?, EscrowError::ExpiredQuote);
    require!(order.buyer_commitment != [0; 32] && order.edition_commitment != [0; 32] && order.offer_commitment != [0; 32] && order.order_nonce != [0; 32], EscrowError::InvalidIdentity);
    Ok(())
}

fn transfer_claim(ctx: &Context<Claim>, amount: u64) -> Result<()> {
    let receipt = &ctx.accounts.receipt;
    let bump = [receipt.bump];
    let seeds: &[&[u8]] = &[b"purchase", receipt.config.as_ref(), &receipt.buyer_commitment, &receipt.edition_commitment, &bump];
    token::transfer_checked(CpiContext::new_with_signer(ctx.accounts.token_program.to_account_info(), TransferChecked {
        from: ctx.accounts.vault.to_account_info(), mint: ctx.accounts.mint.to_account_info(),
        to: ctx.accounts.destination.to_account_info(), authority: receipt.to_account_info(),
    }, &[seeds]), amount, 6)
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ EscrowError::WrongAuthority)]
    pub program: Program<'info, crate::program::ThesisEscrow>,
    #[account(constraint = program_data.upgrade_authority_address == Some(authority.key()) @ EscrowError::WrongAuthority)]
    pub program_data: Account<'info, ProgramData>,
    #[account(init, payer = authority, space = 8 + EscrowConfig::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, EscrowConfig>,
    pub mint: Account<'info, Mint>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(order: PurchaseOrder)]
pub struct Purchase<'info> {
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, EscrowConfig>,
    #[account(address = config.quote_authority)]
    pub quote_authority: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: immutable beneficiary chosen by the co-signing quote authority. No data read/written.
    pub creator: UncheckedAccount<'info>,
    #[account(init, payer = payer, space = 8 + PurchaseReceipt::INIT_SPACE,
        seeds = [b"purchase", config.key().as_ref(), &order.buyer_commitment, &order.edition_commitment], bump)]
    pub receipt: Account<'info, PurchaseReceipt>,
    #[account(init, payer = payer, seeds = [b"vault", receipt.key().as_ref()], bump,
        token::mint = mint, token::authority = receipt)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = mint, token::authority = payer)]
    pub payer_source: Account<'info, TokenAccount>,
    #[account(address = config.mint, constraint = mint.decimals == 6 @ EscrowError::InvalidMint)]
    pub mint: Account<'info, Mint>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Claim<'info> {
    #[account(mut, seeds = [b"purchase", receipt.config.as_ref(), &receipt.buyer_commitment, &receipt.edition_commitment], bump = receipt.bump)]
    pub receipt: Account<'info, PurchaseReceipt>,
    #[account(mut, seeds = [b"vault", receipt.key().as_ref()], bump = receipt.vault_bump,
        token::mint = mint, token::authority = receipt)]
    pub vault: Account<'info, TokenAccount>,
    pub beneficiary: Signer<'info>,
    #[account(mut, token::mint = mint, token::authority = beneficiary, constraint = destination.key() != vault.key())]
    pub destination: Account<'info, TokenAccount>,
    #[account(address = receipt.mint, constraint = mint.decimals == 6 @ EscrowError::InvalidMint)]
    pub mint: Account<'info, Mint>,
    pub token_program: Program<'info, Token>,
}

#[account]
#[derive(InitSpace)]
pub struct EscrowConfig {
    pub quote_authority: Pubkey,
    pub treasury: Pubkey,
    pub mint: Pubkey,
    pub chain_domain: [u8; 32],
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct PurchaseOrder {
    pub buyer_commitment: [u8; 32],
    pub edition_commitment: [u8; 32],
    pub offer_commitment: [u8; 32],
    pub order_nonce: [u8; 32],
    pub gross_atomic: u64,
    pub expires_at: i64,
}

#[account]
#[derive(InitSpace)]
pub struct PurchaseReceipt {
    pub config: Pubkey,
    pub payer: Pubkey,
    pub creator: Pubkey,
    pub treasury: Pubkey,
    pub mint: Pubkey,
    pub buyer_commitment: [u8; 32],
    pub edition_commitment: [u8; 32],
    pub offer_commitment: [u8; 32],
    pub order_nonce: [u8; 32],
    pub gross_atomic: u64,
    pub creator_atomic: u64,
    pub platform_atomic: u64,
    pub purchased_at: i64,
    pub expires_at: i64,
    pub purchase_slot: u64,
    pub creator_claimed: bool,
    pub platform_claimed: bool,
    pub bump: u8,
    pub vault_bump: u8,
}

#[error_code]
pub enum EscrowError {
    #[msg("Quote is expired or exceeds fifteen minutes")] ExpiredQuote,
    #[msg("Invalid atomic amount")] InvalidAmount,
    #[msg("Invalid identity or commitment")] InvalidIdentity,
    #[msg("Only the upgrade authority can initialize")] WrongAuthority,
    #[msg("Only six-decimal classic SPL tokens are supported")] InvalidMint,
    #[msg("Vault did not receive the exact amount")] InvalidTransfer,
    #[msg("Only the fixed beneficiary can withdraw")] WrongBeneficiary,
    #[msg("This allocation has already been claimed")] AlreadyClaimed,
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quote_bounds_and_encoding() {
        let mut order = PurchaseOrder { buyer_commitment: [1;32], edition_commitment: [2;32], offer_commitment: [3;32], order_nonce: [4;32], gross_atomic: 10_000_001, expires_at: 1_700_000_100 };
        assert!(validate_order(&order, 1_700_000_000).is_ok());
        let bytes = order.try_to_vec().unwrap();
        assert_eq!(bytes.len(), 144);
        assert_eq!(&bytes[128..136], &10_000_001u64.to_le_bytes());
        assert_eq!(&bytes[136..144], &1_700_000_100i64.to_le_bytes());
        order.expires_at = 1_700_000_000;
        assert!(validate_order(&order, 1_700_000_000).is_err());
        order.expires_at = 1_700_000_901;
        assert!(validate_order(&order, 1_700_000_000).is_err());
        order.expires_at = 1_700_000_100;
        order.gross_atomic = MAX_ATOMIC + 1;
        assert!(validate_order(&order, 1_700_000_000).is_err());
        order.gross_atomic = 0;
        assert!(validate_order(&order, 1_700_000_000).is_err());
        order.gross_atomic = 1;
        order.buyer_commitment = [0;32];
        assert!(validate_order(&order, 1_700_000_000).is_err());
        assert_eq!(EscrowConfig::INIT_SPACE, 129);
        assert_eq!(PurchaseReceipt::INIT_SPACE, 340);
    }
}
