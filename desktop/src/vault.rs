// A single generic credential, scoped to the signed-in Windows account.
// The renderer can reconnect or forget it, but cannot read its contents.
use crate::subsonic::{Config, Result};

#[cfg(windows)]
use windows_sys::Win32::{
    Foundation::{ERROR_NOT_FOUND, GetLastError},
    Security::Credentials::*,
};
#[cfg(all(test, windows))]
fn target() -> Vec<u16> {
    static NAME: std::sync::OnceLock<Vec<u16>> = std::sync::OnceLock::new();
    NAME.get_or_init(|| {
        format!("SurkoDesktop/Test/{}\0", uuid::Uuid::new_v4())
            .encode_utf16()
            .collect()
    })
    .clone()
}
#[cfg(all(not(test), windows))]
fn target() -> Vec<u16> {
    "SurkoDesktop/Subsonic/v1\0".encode_utf16().collect()
}

#[cfg(windows)]
pub fn save(config: &Config) -> Result<()> {
    let mut target = target();
    let mut username: Vec<_> = "Surko Desktop\0".encode_utf16().collect();
    let mut bytes = serde_json::to_vec(config).map_err(|_| "No se pudo preparar la conexión.")?;
    if bytes.len() > CRED_MAX_CREDENTIAL_BLOB_SIZE as usize {
        return Err("La conexión supera el límite de Windows. Desactiva Recordar para continuar.");
    }
    let cred = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: target.as_mut_ptr(),
        UserName: username.as_mut_ptr(),
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        CredentialBlobSize: bytes.len() as u32,
        CredentialBlob: bytes.as_mut_ptr(),
        ..Default::default()
    };
    // All buffers are owned here and stay alive for this synchronous API call.
    if unsafe { CredWriteW(&cred, 0) } == 0 {
        return Err("Windows no pudo guardar la conexión. Desactiva Recordar para continuar.");
    }
    Ok(())
}
#[cfg(windows)]
pub fn read() -> Result<Option<Config>> {
    let mut raw = std::ptr::null_mut();
    // A successful CredReadW owns a single block, released after deserialization.
    unsafe {
        if CredReadW(target().as_ptr(), CRED_TYPE_GENERIC, 0, &mut raw) == 0 {
            return if GetLastError() == ERROR_NOT_FOUND {
                Ok(None)
            } else {
                Err("No se pudo leer el Administrador de credenciales.")
            };
        }
        let cred = &*raw;
        let result = if cred.CredentialBlob.is_null() || cred.CredentialBlobSize == 0 {
            None
        } else {
            serde_json::from_slice(std::slice::from_raw_parts(
                cred.CredentialBlob,
                cred.CredentialBlobSize as usize,
            ))
            .ok()
        };
        CredFree(raw.cast());
        result
            .map(Some)
            .ok_or("La conexión guardada está dañada. Olvídala y vuelve a conectar.")
    }
}
#[cfg(windows)]
pub fn clear() -> Result<()> {
    // The target name is NUL terminated and belongs exclusively to this app.
    unsafe {
        if CredDeleteW(target().as_ptr(), CRED_TYPE_GENERIC, 0) == 0
            && GetLastError() != ERROR_NOT_FOUND
        {
            return Err("No se pudo borrar la conexión de Windows.");
        }
    }
    Ok(())
}

// The Linux integration harness deliberately has no persistence fallback.
#[cfg(not(windows))]
pub fn save(_: &Config) -> Result<()> {
    Err("Guardar requiere Windows.")
}
#[cfg(not(windows))]
pub fn read() -> Result<Option<Config>> {
    Ok(None)
}
#[cfg(not(windows))]
pub fn clear() -> Result<()> {
    Ok(())
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    #[test]
    fn credential_round_trip() {
        let data:Config=serde_json::from_value(serde_json::json!({
            "url":"https://example.org","key":true,"secret":"temporary","user":"","headers":[["X-App","trial"]]
        })).unwrap();
        save(&data).unwrap();
        let result = read();
        clear().unwrap();
        assert!(read().unwrap().is_none());
        assert_eq!(
            serde_json::to_value(result.unwrap().unwrap()).unwrap(),
            serde_json::to_value(data).unwrap()
        );
    }
}
