'use strict';

const form = document.getElementById('booking-form');
const editingIdInput = document.getElementById('editing-id');
const formHeading = document.getElementById('form-heading');
const submitBtn = document.getElementById('submit-btn');
const cancelEditBtn = document.getElementById('cancel-edit-btn');
const messageEl = document.getElementById('form-message');
const listEl = document.getElementById('booking-list');
const statusFilterEl = document.getElementById('status-filter');

function setMessage(text, isError = false) {
  messageEl.textContent = text;
  messageEl.className = `message ${isError ? 'error' : 'ok'}`;
}

function toLocalInputValue(isoString) {
  const d = new Date(isoString);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function localInputToUtcIso(localValue) {
  return new Date(localValue).toISOString();
}

function resetForm() {
  form.reset();
  editingIdInput.value = '';
  formHeading.textContent = 'Tạo lịch đặt phòng mới';
  submitBtn.textContent = 'Đặt phòng';
  cancelEditBtn.classList.add('hidden');
}

function escapeText(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

async function loadBookings() {
  const filter = statusFilterEl.value;
  const query = filter ? `?status=${encodeURIComponent(filter)}` : '';
  const res = await fetch(`/api/bookings${query}`);
  const data = await res.json();

  if (!res.ok) {
    listEl.innerHTML = `<p class="message error">${escapeText(data.error || 'Lỗi tải dữ liệu')}</p>`;
    return;
  }

  if (data.bookings.length === 0) {
    listEl.innerHTML = '<p class="meta">Chưa có lịch đặt nào.</p>';
    return;
  }

  listEl.innerHTML = data.bookings
    .map((b) => {
      const startText = new Date(b.startTime).toLocaleString();
      const endText = new Date(b.endTime).toLocaleString();
      const statusLabel = b.status === 'cancelled' ? 'Đã hủy (còn lưu lịch sử)' : 'Đã xác nhận';
      const actionButtons =
        b.status === 'confirmed'
          ? `<div class="item-actions">
               <button type="button" class="secondary edit-btn" data-id="${escapeText(b.id)}">Sửa</button>
               <button type="button" class="danger cancel-btn" data-id="${escapeText(b.id)}">Hủy lịch</button>
             </div>`
          : '';

      return `
        <article class="booking-item ${b.status}">
          <div>
            <strong>${escapeText(b.title)}</strong>
            <span class="badge ${b.status}">${statusLabel}</span>
          </div>
          <div class="meta">
            ${escapeText(b.room)} • ${escapeText(b.userName)} (${escapeText(b.userEmail)})
          </div>
          <div class="meta">
            ${escapeText(startText)} → ${escapeText(endText)} (${b.durationMinutes} phút • UTC date: ${escapeText(b.bookingDate)})
          </div>
          ${b.notes ? `<div class="meta">Ghi chú: ${escapeText(b.notes)}</div>` : ''}
          ${b.cancelReason ? `<div class="meta">Lý do hủy: ${escapeText(b.cancelReason)}</div>` : ''}
          ${actionButtons}
        </article>
      `;
    })
    .join('');

  listEl.querySelectorAll('.edit-btn').forEach((btn) => {
    btn.addEventListener('click', () => startEdit(data.bookings.find((x) => x.id === btn.dataset.id)));
  });

  listEl.querySelectorAll('.cancel-btn').forEach((btn) => {
    btn.addEventListener('click', () => handleCancel(btn.dataset.id));
  });
}

function startEdit(booking) {
  if (!booking) return;
  editingIdInput.value = booking.id;
  document.getElementById('room').value = booking.room;
  document.getElementById('title').value = booking.title;
  document.getElementById('userName').value = booking.userName;
  document.getElementById('userEmail').value = booking.userEmail;
  document.getElementById('startLocal').value = toLocalInputValue(booking.startTime);
  document.getElementById('endLocal').value = toLocalInputValue(booking.endTime);
  document.getElementById('notes').value = booking.notes || '';
  formHeading.textContent = 'Chỉnh sửa lịch đặt';
  submitBtn.textContent = 'Lưu thay đổi';
  cancelEditBtn.classList.remove('hidden');
  setMessage('');
}

async function handleCancel(id) {
  const reason = window.prompt('Lý do hủy lịch (dữ liệu lịch sử vẫn được giữ lại):', 'Thay đổi kế hoạch');
  if (reason === null) return;

  const res = await fetch(`/api/bookings/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason }),
  });
  const data = await res.json();
  if (!res.ok) {
    setMessage(data.error || 'Không thể hủy lịch', true);
    return;
  }
  setMessage('Đã hủy lịch và vẫn bảo toàn dữ liệu lịch sử.');
  await loadBookings();
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  setMessage('');

  const payload = {
    room: document.getElementById('room').value,
    title: document.getElementById('title').value,
    userName: document.getElementById('userName').value,
    userEmail: document.getElementById('userEmail').value,
    startTime: localInputToUtcIso(document.getElementById('startLocal').value),
    endTime: localInputToUtcIso(document.getElementById('endLocal').value),
    notes: document.getElementById('notes').value,
  };

  const editingId = editingIdInput.value;
  const url = editingId ? `/api/bookings/${encodeURIComponent(editingId)}` : '/api/bookings';
  const method = editingId ? 'PATCH' : 'POST';

  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();

  if (!res.ok) {
    setMessage(data.error || 'Có lỗi xảy ra', true);
    return;
  }

  setMessage(editingId ? 'Đã cập nhật lịch đặt thành công.' : 'Đã đặt phòng thành công.');
  resetForm();
  await loadBookings();
});

cancelEditBtn.addEventListener('click', () => {
  resetForm();
  setMessage('');
});

statusFilterEl.addEventListener('change', loadBookings);
loadBookings();