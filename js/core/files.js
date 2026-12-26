(function (root, factory) {
  'use strict';
  const api = factory(root);
  root.HCF = root.HCF || {};
  root.HCF.files = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const DB_NAME = 'hunaochufang-files';
  const DB_VERSION = 1;
  const PHOTO_STORE = 'photos';
  const MAX_EDGE = 720;
  const JPEG_QUALITY = 0.82;
  let databasePromise = null;
  let fileBridge = null;

  function newPhotoId() {
    return 'photo-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
  }

  function setFileBridge(bridge) {
    fileBridge = bridge && typeof bridge === 'object' ? bridge : null;
  }

  function getFileBridge() {
    return fileBridge;
  }

  function bytesToBase64(bytes) {
    let binary = '';
    const chunk = 0x8000;
    for (let index = 0; index < bytes.length; index += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(index, index + chunk));
    }
    if (typeof root.btoa === 'function') return root.btoa(binary);
    if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
    return binary;
  }

  function base64ToBytes(value) {
    const clean = String(value || '');
    if (typeof root.atob === 'function') {
      const binary = root.atob(clean);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      return bytes;
    }
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(clean, 'base64'));
    throw new Error('Base64 解码不可用');
  }

  function openDatabase() {
    if (databasePromise) return databasePromise;
    databasePromise = new Promise(function (resolve, reject) {
      if (!root.indexedDB) {
        reject(new Error('IndexedDB is not available'));
        return;
      }
      const request = root.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = function () {
        const database = request.result;
        if (!database.objectStoreNames.contains(PHOTO_STORE)) {
          database.createObjectStore(PHOTO_STORE, { keyPath: 'id' });
        }
      };
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error || new Error('Failed to open photo database')); };
    });
    return databasePromise;
  }

  function runPhotoRequest(mode, action) {
    return openDatabase().then(function (database) {
      return new Promise(function (resolve, reject) {
        const transaction = database.transaction(PHOTO_STORE, mode);
        const store = transaction.objectStore(PHOTO_STORE);
        let result;
        const request = action(store);
        if (request) {
          request.onsuccess = function () { result = request.result; };
          request.onerror = function () { reject(request.error || new Error('Photo request failed')); };
        }
        transaction.oncomplete = function () { resolve(result); };
        transaction.onerror = function () { reject(transaction.error || new Error('Photo transaction failed')); };
        transaction.onabort = function () { reject(transaction.error || new Error('Photo transaction aborted')); };
      });
    });
  }

  function compressImage(blob, options) {
    const opts = options || {};
    const maxEdge = Number(opts.maxEdge) || MAX_EDGE;
    const quality = Number(opts.quality) || JPEG_QUALITY;
    return new Promise(function (resolve, reject) {
      if (typeof document === 'undefined' || typeof Image === 'undefined' || typeof document.createElement !== 'function') {
        reject(new Error('Image compression is not available'));
        return;
      }
      const objectUrl = root.URL.createObjectURL(blob);
      const image = new Image();
      image.onload = function () {
        try {
          const longest = Math.max(image.naturalWidth || image.width, image.naturalHeight || image.height);
          const ratio = longest > maxEdge ? maxEdge / longest : 1;
          const width = Math.max(1, Math.round((image.naturalWidth || image.width) * ratio));
          const height = Math.max(1, Math.round((image.naturalHeight || image.height) * ratio));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext('2d');
          if (!context) throw new Error('Canvas is not available');
          context.fillStyle = '#FFFDF7';
          context.fillRect(0, 0, width, height);
          context.drawImage(image, 0, 0, width, height);
          canvas.toBlob(function (compressed) {
            root.URL.revokeObjectURL(objectUrl);
            if (!compressed) {
              reject(new Error('Failed to compress image'));
              return;
            }
            resolve({ blob: compressed, width: width, height: height });
          }, 'image/jpeg', quality);
        } catch (error) {
          root.URL.revokeObjectURL(objectUrl);
          reject(error);
        }
      };
      image.onerror = function () {
        root.URL.revokeObjectURL(objectUrl);
        reject(new Error('Failed to read image'));
      };
      image.src = objectUrl;
    });
  }

  function savePhoto(blob, options) {
    if (!blob || typeof blob.size !== 'number' || typeof blob.type !== 'string') {
      return Promise.reject(new TypeError('savePhoto expects a Blob or File'));
    }
    return compressImage(blob, options).then(function (compressed) {
      const record = {
        id: newPhotoId(),
        blob: compressed.blob,
        type: compressed.blob.type || 'image/jpeg',
        width: compressed.width,
        height: compressed.height,
        createdAt: new Date().toISOString()
      };
      return runPhotoRequest('readwrite', function (store) { return store.put(record); }).then(function () {
        return record.id;
      });
    });
  }

  function getPhoto(photoId) {
    if (!photoId) return Promise.resolve(null);
    return runPhotoRequest('readonly', function (store) { return store.get(photoId); }).then(function (record) {
      return record || null;
    });
  }

  function getPhotoUrl(photoId) {
    return getPhoto(photoId).then(function (record) {
      return record && record.blob ? root.URL.createObjectURL(record.blob) : null;
    });
  }

  function revokePhotoUrl(url) {
    if (url) root.URL.revokeObjectURL(url);
  }

  function removePhoto(photoId) {
    if (!photoId) return Promise.resolve();
    return runPhotoRequest('readwrite', function (store) { return store.delete(photoId); }).then(function () {});
  }

  function getAllPhotos() {
    return runPhotoRequest('readonly', function (store) { return store.getAll(); }).then(function (records) {
      return Array.isArray(records) ? records : [];
    });
  }

  function replacePhotos(records) {
    const list = Array.isArray(records) ? records : [];
    for (const record of list) {
      if (!record || !record.id || !record.blob || typeof record.blob.size !== 'number') {
        return Promise.reject(new TypeError('replacePhotos expects photo records with id and blob'));
      }
    }
    return openDatabase().then(function (database) {
      return new Promise(function (resolve, reject) {
        const transaction = database.transaction(PHOTO_STORE, 'readwrite');
        const store = transaction.objectStore(PHOTO_STORE);
        store.clear();
        list.forEach(function (record) {
          store.put({
            id: String(record.id),
            blob: record.blob,
            type: record.type || record.blob.type || 'image/jpeg',
            width: Number(record.width) || 0,
            height: Number(record.height) || 0,
            createdAt: record.createdAt || new Date().toISOString()
          });
        });
        transaction.oncomplete = function () { resolve(list.length); };
        transaction.onerror = function () { reject(transaction.error || new Error('Photo transaction failed')); };
        transaction.onabort = function () { reject(transaction.error || new Error('Photo transaction aborted')); };
      });
    });
  }

  function exportFile(filename, blob) {
    if (fileBridge && typeof fileBridge.saveFile === 'function') {
      return Promise.resolve().then(function () {
        if (!blob || typeof blob.arrayBuffer !== 'function') throw new Error('exportFile requires a Blob');
        return blob.arrayBuffer();
      }).then(function (buffer) {
        return fileBridge.saveFile(
          String(filename || 'backup'),
          bytesToBase64(new Uint8Array(buffer)),
          blob.type || 'application/octet-stream'
        );
      }).then(function () {});
    }
    return new Promise(function (resolve, reject) {
      try {
        if (typeof document === 'undefined' || !blob) throw new Error('exportFile requires a browser and a Blob');
        const url = root.URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = String(filename || 'backup');
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(function () { root.URL.revokeObjectURL(url); }, 1000);
        resolve();
      } catch (error) {
        reject(error);
      }
    });
  }

  function importFile(options) {
    const opts = options || {};
    if (fileBridge && typeof fileBridge.pickFile === 'function') {
      return Promise.resolve().then(function () {
        return fileBridge.pickFile(opts);
      }).then(function (picked) {
        if (!picked) return null;
        if (typeof File !== 'undefined' && picked instanceof File) return picked;
        if (typeof picked.arrayBuffer === 'function') return picked;
        if (picked.bytes != null || picked.base64 != null) {
          const bytes = picked.bytes != null ? new Uint8Array(picked.bytes) : base64ToBytes(picked.base64);
          const name = String(picked.name || 'backup.zip');
          const type = String(picked.type || 'application/zip');
          if (typeof File !== 'undefined') return new File([bytes], name, { type: type });
          return {
            name: name,
            type: type,
            size: bytes.length,
            arrayBuffer: function () {
              return Promise.resolve(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
            }
          };
        }
        return picked;
      });
    }
    return new Promise(function (resolve) {
      if (typeof document === 'undefined') {
        resolve(null);
        return;
      }
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = opts.accept || '';
      input.style.display = 'none';
      let settled = false;
      let focusTimer = null;
      function finish(file) {
        if (settled) return;
        settled = true;
        if (focusTimer) clearTimeout(focusTimer);
        root.removeEventListener('focus', onFocus);
        input.remove();
        resolve(file || null);
      }
      function onFocus() {
        setTimeout(function () { if (!input.files || !input.files.length) finish(null); }, 300);
      }
      input.addEventListener('change', function () { finish(input.files && input.files[0] ? input.files[0] : null); });
      document.body.appendChild(input);
      input.click();
      focusTimer = setTimeout(function () { root.addEventListener('focus', onFocus); }, 300);
    });
  }

  return Object.freeze({
    DB_NAME: DB_NAME,
    MAX_EDGE: MAX_EDGE,
    savePhoto: savePhoto,
    compressImage: compressImage,
    getPhoto: getPhoto,
    getPhotoUrl: getPhotoUrl,
    revokePhotoUrl: revokePhotoUrl,
    removePhoto: removePhoto,
    getAllPhotos: getAllPhotos,
    replacePhotos: replacePhotos,
    setFileBridge: setFileBridge,
    getFileBridge: getFileBridge,
    exportFile: exportFile,
    importFile: importFile
  });
});
