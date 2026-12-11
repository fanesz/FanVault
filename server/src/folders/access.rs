use crate::auth::extractor::AuthUser;
use crate::error::AppError;
use sqlx::SqlitePool;

#[derive(Debug, Clone)]
pub struct EffectiveAccess {
    pub can_read: bool,
    pub can_write: bool,
    pub can_manage: bool,
    pub effective_mode: String,
    pub inherited_from_id: Option<String>,
}

#[derive(Debug, sqlx::FromRow)]
struct FolderNode {
    id: String,
    parent_id: Option<String>,
    owner_id: String,
    access_mode: String,
}

pub async fn resolve_folder_access(
    pool: &SqlitePool,
    user: &AuthUser,
    folder_id: &str,
) -> Result<EffectiveAccess, AppError> {
    let mut current_id = Some(folder_id.to_string());
    let mut visited = 0usize;
    let mut target_owner: Option<String> = None;
    let mut effective_folder: Option<FolderNode> = None;
    let mut chain_ids: Vec<String> = Vec::new();
    let mut chain_has_owner = false;

    while let Some(id) = current_id {
        visited += 1;
        if visited > 64 {
            return Err(AppError::Internal(anyhow::anyhow!(
                "Folder hierarchy cycle detected"
            )));
        }

        let node: Option<FolderNode> = sqlx::query_as(
            "SELECT id, parent_id, owner_id, access_mode FROM folders WHERE id = ? AND deleted_at IS NULL",
        )
        .bind(&id)
        .fetch_optional(pool)
        .await?;

        let Some(node) = node else {
            return Err(AppError::NotFound("Folder tidak ditemukan".to_string()));
        };

        if target_owner.is_none() {
            target_owner = Some(node.owner_id.clone());
        }
        if node.owner_id == user.id {
            chain_has_owner = true;
        }
        chain_ids.push(node.id.clone());

        if node.access_mode != "inherit" || node.parent_id.is_none() {
            effective_folder = Some(node);
            break;
        }

        current_id = node.parent_id;
    }

    let Some(eff) = effective_folder else {
        return Err(AppError::NotFound("Folder tidak ditemukan".to_string()));
    };

    let effective_mode = if eff.access_mode == "inherit" {
        "private".to_string()
    } else {
        eff.access_mode.clone()
    };

    let inherited_from_id = if eff.id != folder_id {
        Some(eff.id.clone())
    } else {
        None
    };

    let is_owner = target_owner.as_deref() == Some(user.id.as_str()) || chain_has_owner;
    if user.is_admin() || is_owner {
        return Ok(EffectiveAccess {
            can_read: true,
            can_write: true,
            can_manage: true,
            effective_mode,
            inherited_from_id,
        });
    }

    // Check explicit permissions across ALL visited folders in the chain (closest-first priority)
    let placeholders = vec!["?"; chain_ids.len()].join(", ");
    let perm_sql = format!(
        "SELECT folder_id, permission FROM folder_permissions WHERE user_id = ? AND folder_id IN ({placeholders})"
    );
    let mut perm_query = sqlx::query_as::<_, (String, String)>(&perm_sql).bind(&user.id);
    for cid in &chain_ids {
        perm_query = perm_query.bind(cid);
    }
    let perm_rows: Vec<(String, String)> = perm_query.fetch_all(pool).await?;
    let perm = chain_ids.iter().find_map(|cid| {
        perm_rows
            .iter()
            .find(|(fid, _)| fid == cid)
            .map(|(_, p)| p.as_str())
    });

    let (can_read, can_write) = match effective_mode.as_str() {
        "public_write" | "public_read" => (true, true),
        _ => match perm {
            Some("write") => (true, true),
            Some("read") => (true, false),
            _ => (false, false),
        },
    };

    Ok(EffectiveAccess {
        can_read,
        can_write,
        can_manage: false,
        effective_mode,
        inherited_from_id,
    })
}

pub async fn resolve_file_read_write(
    pool: &SqlitePool,
    user: &AuthUser,
    folder_id: Option<&str>,
    file_owner_id: &str,
    visibility: &str,
) -> Result<(bool, bool), AppError> {
    if user.is_admin() || file_owner_id == user.id {
        return Ok((true, true));
    }
    match folder_id {
        Some(fid) => {
            let acc = resolve_folder_access(pool, user, fid).await?;
            Ok((acc.can_read, acc.can_write))
        }
        None => {
            if visibility == "public" {
                Ok((true, true))
            } else {
                Ok((false, false))
            }
        }
    }
}
