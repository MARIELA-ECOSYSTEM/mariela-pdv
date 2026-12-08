// O Tauri é apenas a casca desktop do frontend React.
// Nenhuma lógica de negócio, banco de dados ou API vive aqui:
// os dados oficiais vêm da API remota configurada em VITE_API_URL.
pub fn run() {
    tauri::Builder::default()
        // G.5 — abre links `https://wa.me/` no app/navegador padrão (permissão
        // restrita em capabilities/default.json). Nada é enviado pelo PDV.
        .plugin(tauri_plugin_opener::init())
        .run(tauri::generate_context!())
        .expect("erro ao iniciar a aplicação MARIELA PDV");
}
