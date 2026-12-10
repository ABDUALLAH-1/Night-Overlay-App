use mongodb::Client;
use std::sync::Arc;
use crate::state::AppState;

pub async fn init_mongo(uri: &str, db_name: &str, state: Arc<AppState>) -> Result<(), String> {
    match Client::with_uri_str(uri).await {
        Ok(client) => {
            let db = client.database(db_name);
            *state.db.write() = Some(db);
            println!("[NightOS DB] Connected to MongoDB ({}) successfully.", db_name);
            Ok(())
        }
        Err(e) => {
            eprintln!("[NightOS DB] Failed to connect to MongoDB: {}", e);
            Err(e.to_string())
        }
    }
}
