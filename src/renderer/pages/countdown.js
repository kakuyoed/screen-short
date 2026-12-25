const { seconds } = await window.api.init();
const count = document.getElementById('count');
let left = seconds;
count.textContent = left;
setInterval(() => { count.textContent = Math.max(1, --left); }, 1000);
