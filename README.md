# Assistente IA

Copiloto pessoal de estudos e projetos com interface estática em `public/`, backend **FastAPI + LangChain + Gemini** em `api/` (pronto para deploy na **Vercel**), sincronização de conta via **Firebase Auth + Cloud Firestore** e integração com **Google Agenda**.

## Estrutura do projeto

```text
.
├── api/                     # Backend FastAPI (Vercel Python Function)
│   ├── index.py             # Entrypoint ASGI (/api/health, /api/chat + StaticFiles local)
│   ├── config.py            # Carregamento de variáveis de ambiente (.env / Vercel)
│   ├── schemas.py           # Contratos Pydantic (ChatRequest, ChatResponse, EventProposal)
│   └── llm.py               # Integração LangChain + ChatGoogleGenerativeAI (Gemini)
├── public/                  # Frontend estático (servido pela CDN da Vercel)
│   ├── index.html
│   ├── css/                 # style.css, auralis.css
│   ├── js/                  # app.js, account.js, calendar.js, firebase-config.js, motion.js
│   ├── assets/              # Imagens do humanoide, núcleo e elétrons
│   └── fonts/               # Fontes locais
├── vercel.json              # Configuração da Vercel (public/ + rewrite /api/* -> FastAPI)
├── requirements.txt         # Dependências Python (FastAPI, Uvicorn, LangChain, Gemini)
├── firebase.json            # Configuração do Firestore
├── firestore.rules          # Regras de segurança do Firestore
└── .env.example             # Modelo de variáveis de ambiente (sem credenciais)
```

## Como rodar localmente

1. Crie e ative um ambiente virtual Python e instale as dependências:

```bash
python -m venv .venv
# Windows (PowerShell):
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

2. Copie `.env.example` para `.env` e preencha `GEMINI_API_KEY`:

```bash
cp .env.example .env
```

3. Suba o servidor FastAPI (que também serve o frontend em `public/` localmente):

```bash
uvicorn api.index:app --reload --port 8000
```

Acesse http://localhost:8000 (e a documentação interativa da API em http://localhost:8000/api/docs).

## Deploy na Vercel

1. Conecte o repositório na **Vercel** (não precisa configurar Framework Preset; o `vercel.json` já define `outputDirectory: "public"` e direciona `/api/*` para `api/index.py`).
2. Em **Project Settings → Environment Variables**, adicione:
   - `GEMINI_API_KEY` (obrigatória — mantenha como *Sensitive/Secret*)
   - `GEMINI_MODEL` (opcional, padrão: `gemini-3.5-flash-lite`)
   - `REQUIRE_AUTH=true` (recomendado em produção — exige login Firebase válido nas rotas `/api/chat`, `/api/chat/stream` e `/api/transcribe`)
   - `FIREBASE_PROJECT_ID=assistente-ia-ep`
   - `ALLOWED_EMAILS` (opcional — lista de e-mails autorizados separados por vírgula)
3. No **Firebase Console → Authentication → Settings → Authorized domains**, adicione o domínio gerado pela Vercel (ex.: `seu-projeto.vercel.app`) — e remova o domínio antigo do GitHub Pages se não for mais usar.
4. Faça o deploy. O selo no topo do chat mudará para **Gemini · LangChain** assim que `/api/health` confirmar as credenciais (ou **Entrar p/ IA** se `REQUIRE_AUTH=true` e você ainda não estiver logado).

## Testes automatizados

```bash
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
# ou, se tiver pytest instalado:
pytest -v
```

## Conta pessoal (Firebase)

1. No console Firebase, registre o aplicativo Web e mantenha a configuração pública em `public/js/firebase-config.js` (`window.assistantFirebaseConfig`).
2. Em **Authentication**, habilite o provedor **Google** e autorize seu domínio da Vercel (e `localhost` para testes locais).
3. No **Cloud Firestore**, publique o conteúdo de `firestore.rules`. Cada usuário autenticado só pode ler e alterar o próprio documento (até 900 mil caracteres serializados, com controle de revisão contra conflitos).
