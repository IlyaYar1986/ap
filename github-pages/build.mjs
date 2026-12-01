import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(root, "dist-pages");
let html = await readFile(resolve(root, "index.html"), "utf8");
const seed = JSON.parse(await readFile(resolve(root, "seed.json"), "utf8"));

function replaceOnce(source, pattern, replacement, label) {
  if (!source.includes(pattern)) throw new Error(`Could not find source section: ${label}`);
  return source.replace(pattern, replacement);
}

html = replaceOnce(html,
  'async function loadState(){var r=await fetch("/api/state");if(!r.ok)throw new Error("Не удалось загрузить оценки");var j=await r.json();applyImport(j);render();setSave("Данные загружены из общей базы",true)}',
  'async function loadState(){var saved=localStorage.getItem("ap_scoring_state");if(saved){applyImport(JSON.parse(saved))}else{var r=await fetch("./seed.json");if(!r.ok)throw new Error("Не удалось загрузить начальные оценки");applyImport(await r.json());saveAll()}render();setSave("Автосохранение в этом браузере включено",true)}',
  "load state");
html = replaceOnce(html,
  'async function checkSession(){try{var r=await fetch("/api/session");if(r.ok){unlock();await loadState()}}catch(e){document.getElementById("loginError").textContent="Не удалось связаться с сервером."}}',
  'async function checkSession(){if(sessionStorage.getItem("ap_scoring_auth")==="1"){unlock();try{await loadState()}catch(e){document.getElementById("loginError").textContent=e.message}}}',
  "session check");
const oldLogin = `  document.getElementById("loginForm").addEventListener("submit",async function(e){
    e.preventDefault();var button=this.querySelector("button[type=submit]"),error=document.getElementById("loginError");
    button.disabled=true;button.textContent="Проверка…";error.textContent="";
    try{var r=await fetch("/api/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({username:document.getElementById("loginName").value.trim(),password:document.getElementById("loginPassword").value.trim()})});if(!r.ok)throw new Error("Неверный логин или пароль.");unlock();await loadState()}
    catch(err){error.textContent=err.message||"Не удалось выполнить вход."}
    button.disabled=false;button.textContent="Войти";
  });`;
const newLogin = `  document.getElementById("loginForm").addEventListener("submit",async function(e){
    e.preventDefault();var button=this.querySelector("button[type=submit]"),error=document.getElementById("loginError");
    button.disabled=true;button.textContent="Проверка…";error.textContent="";
    try{if(document.getElementById("loginName").value.trim()!=="ap"||document.getElementById("loginPassword").value.trim()!=="123456")throw new Error("Неверный логин или пароль.");sessionStorage.setItem("ap_scoring_auth","1");unlock();await loadState()}
    catch(err){error.textContent=err.message||"Не удалось выполнить вход."}
    button.disabled=false;button.textContent="Войти";
  });`;
html = replaceOnce(html, oldLogin, newLogin, "login handler");
html = replaceOnce(html,
  '  function save(){\n    var id=cur,payload=JSON.stringify(data.teams[id]);clearTimeout(saveTimers[id]);setSave("Сохранение…",false);\n    saveTimers[id]=setTimeout(async function(){try{var r=await fetch("/api/team/"+encodeURIComponent(id),{method:"PUT",headers:{"content-type":"application/json"},body:payload});if(!r.ok)throw new Error("HTTP "+r.status);setSave("Сохранено в общей базе · "+new Date().toLocaleTimeString("ru-RU"),true)}catch(e){setSave("Ошибка сохранения · проверьте соединение",false)}},250);\n  }\n  async function saveAll(){Object.keys(saveTimers).forEach(function(id){clearTimeout(saveTimers[id])});saveTimers={};try{var r=await fetch("/api/state",{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify(data)});if(!r.ok)throw new Error("HTTP "+r.status);setSave("Данные синхронизированы · "+new Date().toLocaleTimeString("ru-RU"),true)}catch(e){setSave("Ошибка синхронизации · проверьте соединение",false)}}',
  '  function save(){clearTimeout(saveTimers.all);setSave("Сохранение…",false);saveTimers.all=setTimeout(function(){try{localStorage.setItem("ap_scoring_state",JSON.stringify(data));setSave("Сохранено в этом браузере · "+new Date().toLocaleTimeString("ru-RU"),true)}catch(e){setSave("Не удалось сохранить в браузере",false)}},250)}\n  function saveAll(){Object.keys(saveTimers).forEach(function(id){clearTimeout(saveTimers[id])});saveTimers={};try{localStorage.setItem("ap_scoring_state",JSON.stringify(data));setSave("Изменения сохранены в этом браузере",true)}catch(e){setSave("Не удалось сохранить в браузере",false)}}',
  "local save");
html = replaceOnce(html,
  'document.getElementById("logout").addEventListener("click",async function(){await fetch("/api/logout",{method:"POST"});document.body.classList.add("locked");document.getElementById("loginGate").hidden=false;document.getElementById("loginPassword").value=""});',
  'document.getElementById("logout").addEventListener("click",function(){sessionStorage.removeItem("ap_scoring_auth");document.body.classList.add("locked");document.getElementById("loginGate").hidden=false;document.getElementById("loginPassword").value=""});',
  "logout");
html = html.replace("Общая база · изменения синхронизируются между устройствами.", "Автосохранение в этом браузере. Для переноса используйте JSON-копию.")
  .replace("Оценки сохраняются в общей базе после каждого изменения.", "Оценки сохраняются автоматически в этом браузере.")
  .replace("Данные загружены из резервной копии: ", "Данные загружены из резервной копии: ");

await mkdir(out, { recursive: true });
await writeFile(resolve(out, "index.html"), html);
await writeFile(resolve(out, "seed.json"), JSON.stringify(seed.teams));
console.log(`GitHub Pages files prepared: ${out}`);
