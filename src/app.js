import i18n from 'i18n';
import {getUserHome} from "./util.js";
import configuration from "../configuration";
const { webUtils } = require('electron')
const ffmpegStatic = require('ffmpeg-static');
const ffprobeStatic = require('ffprobe-static');
const ffmpeg = require('fluent-ffmpeg');
const sharp = require('sharp');
const fs = require("fs");
const path = require('path');
const {ipcRenderer} = require('electron');
const log = require('electron-log');
const imagemin = require('imagemin');
const imageminPngquant = require('imagemin-pngquant');
const imageminOptipng = require('imagemin-optipng');
const imageminSvgo = require('imagemin-svgo');
const imageminGifsicle = require('imagemin-gifsicle');
const imageminWebp = require('imagemin-webp');
const gulp = require('gulp');
const htmlmin = require('gulp-htmlmin');
const uglify = require('gulp-uglify');
const rename = require("gulp-rename");
const cleanCSS = require('gulp-clean-css');
const mime = require('mime');

// Configure logging for renderer process - safely check if transports exist
try {
  if (log.transports && log.transports.file) {
    log.transports.file.level = 'info';
  }
  if (log.transports && log.transports.console) {
    log.transports.console.level = 'info';
  }
} catch (err) {
  // Ignore if transports are not available
}

// Override console in renderer process for production
const originalConsoleLog = console.log;
const originalConsoleError = console.error;
const originalConsoleWarn = console.warn;

console.log = function(...args) {
  try {
    log.info(...args);
  } catch (e) {
    // Fallback to original if log fails
  }
  originalConsoleLog.apply(console, args);
};

console.error = function(...args) {
  try {
    log.error(...args);
  } catch (e) {
    // Fallback to original if log fails
  }
  originalConsoleError.apply(console, args);
};

console.warn = function(...args) {
  try {
    log.warn(...args);
  } catch (e) {
    // Fallback to original if log fails
  }
  originalConsoleWarn.apply(console, args);
};

// Tell fluent-ffmpeg where it can find FFmpeg and FFprobe
console.log('Setting FFmpeg path to:', ffmpegStatic);
console.log('Setting FFprobe path to:', ffprobeStatic.path);
ffmpeg.setFfmpegPath(ffmpegStatic);
ffmpeg.setFfprobePath(ffprobeStatic.path);

// Verify FFmpeg and FFprobe are accessible
try {
  const fs = require('fs');
  if (fs.existsSync(ffmpegStatic)) {
    console.log('FFmpeg binary exists at path');
  } else {
    console.error('FFmpeg binary NOT found at path:', ffmpegStatic);
  }
  if (fs.existsSync(ffprobeStatic.path)) {
    console.log('FFprobe binary exists at path');
  } else {
    console.error('FFprobe binary NOT found at path:', ffprobeStatic.path);
  }
} catch (err) {
  console.error('Error checking FFmpeg/FFprobe paths:', err);
}

const Pie = require("./components/pie");
let jpgValue, webpValue, backup,progressive,png, maxWidth = configuration.get('maxWidth') || 0,
  maxHeight = configuration.get('maxHeight') || 0;
let maxHeightVideo = configuration.get('maxHeightVideo') || 0;

ipcRenderer.on('quality', function (e, arg1, arg2) {
  jpgValue = arg1;
  webpValue = arg2;
});
ipcRenderer.on('backup', function (e, arg1) {
  backup = arg1;
});
ipcRenderer.on('progressive', function (e, arg1) {
  progressive = arg1;
});
ipcRenderer.on('png', function (e, arg1) {
  png = arg1;
});

function setTip() {
  const tip = document.getElementById("tip");
  tip.innerHTML = '';
  if (maxWidth > 0) {
    tip.innerHTML = `maxWidth:${maxWidth}`;
  }
  if (maxHeight > 0) {
    tip.innerHTML = `maxHeight:${maxHeight}`;
  }
  if (maxWidth > 0 && maxHeight > 0) {
    tip.innerHTML = `maxWidth:${maxWidth} maxHeight:${maxHeight}`;
  }
}

setTip()
ipcRenderer.on('maxWidth', function (e, arg1) {
  maxWidth = arg1;
  setTip()
});
ipcRenderer.on('maxHeight', function (e, arg1) {
  maxHeight = arg1;
  setTip()
});
ipcRenderer.on('maxHeightVideo', function (e, arg1) {
  maxHeightVideo = arg1;
});

function getFilesizeInBytes(filename) {
  var stats = fs.statSync(filename);
  return stats.size;
}

async function compressJpeg(filePath) {
  // Read into memory so Sharp doesn't hold the file open when we overwrite it on Windows.
  const input = await fs.promises.readFile(filePath);
  // Resize the oriented pixels in one pass: an intermediate JPEG loses EXIF.
  const image = sharp(input).rotate();
  const width = Number(maxWidth);
  const height = Number(maxHeight);
  // Keep the same width precedence as _sharp when both limits are set.
  if (Number.isInteger(width) && width > 0) {
    image.resize({width, withoutEnlargement: true});
  } else if (Number.isInteger(height) && height > 0) {
    image.resize({height, withoutEnlargement: true});
  }
  const buffer = await image.jpeg({
    mozjpeg: true,
    progressive,
    quality: jpgValue || 80
  }).toBuffer();
  await fs.promises.writeFile(filePath, buffer);
  return buffer;
}

function App(el, options) {
  this.el = typeof el === 'string' ? document.querySelector(el) : el;
  this.options = options;
  this.status = "waiting";
  this.filesArray = [];
  this.diff = 0;
  this.Timer = null;
  this.statusHtml = {
    waiting: '<div class="ui-area-icon"><img width="40" src="data:image/svg+xml,%3Csvg viewBox=\'0 0 1024 1024\' xmlns=\'http://www.w3.org/2000/svg\' width=\'200\' height=\'200\'%3E%3Cpath fill=\'%2340648a50\' d=\'M481.28 715.947a32 32 0 0022.613 9.386h16.214a32.853 32.853 0 0022.613-9.386L761.6 496.64a21.333 21.333 0 000-30.293l-30.293-30.294a20.907 20.907 0 00-29.867 0l-146.773 147.2v-433.92A21.333 21.333 0 00533.333 128h-42.666a21.333 21.333 0 00-21.334 21.333v433.92l-146.773-147.2a21.333 21.333 0 00-30.293 0L262.4 466.347a21.333 21.333 0 000 30.293zM512 625.92zm384 184.747V661.333A21.333 21.333 0 00874.667 640H832a21.333 21.333 0 00-21.333 21.333v149.334H213.333V661.333A21.333 21.333 0 00192 640h-42.667A21.333 21.333 0 00128 661.333v149.334A85.333 85.333 0 00213.333 896h597.334A85.333 85.333 0 00896 810.667z\'/%3E%3C/svg%3E"></div><div class="ui-area-tip ui-area-waiting"></div>',
    drop: '<div class="pie" id="pie">\
            <div class="pie-progress">\
                <div class="pie-progress-fill"></div>\
            </div>\
        </div>\
        <p class="ui-area-tip ui-area-progress pie-percent"></p>'
  }
  this._init();
}

App.start = function (settings) {
  jpgValue = settings.jpg;
  webpValue = settings.webp;
  png = settings.png;
  progressive = settings.progressive;
  backup = settings.backup;
  i18n.configure({
    updateFiles: false,
    locales: ['en-US', 'zh-CN'],
    directory: path.join(settings.appPath, 'locales'),
    defaultLocale: /zh/.test(navigator.language) ? 'zh-CN' : 'en-US'
  });
  return new App('#ui-app');
};

App.prototype = {
  _init: function () {
    this._updateState();
    const waitingEl = this.el.querySelector(".ui-area-waiting");
    if (waitingEl) {
      waitingEl.innerHTML = i18n.__('waiting');
    }

    const importBtn = this.el.querySelector("#import");
    if (importBtn) {
      importBtn.addEventListener("click", (e) => {
        e.preventDefault();
        ipcRenderer.invoke('dialog:openMultiFileSelect').then((paths) => {
          if (paths === undefined) {
            return;
          } // Dialog was cancelled
          this.filesArray = [];
          this.diff = 0;
          this.status = "drop";
          this._updateState();
          for (let p of paths) {
            const mime_type = mime.getType(p);
            this.filesArray.push({
              size: getFilesizeInBytes(p),
              name: path.basename(p),
              path: p,
              type: mime_type
            });
          }
          this._delFiles(this.filesArray);
        });
      });
    }

    // 阻止默认的拖拽行为
    document.addEventListener('dragenter', (e) => {
      e.preventDefault();
      const dropArea = e.target.closest('.ui-area-drop');
      if (dropArea) {
        dropArea.classList.add("ui-area-drop-have");
        const waitingEl = dropArea.querySelector(".ui-area-waiting");
        if (waitingEl) {
          waitingEl.innerHTML = i18n.__('dragenter');
        }
      }
    });

    document.addEventListener('dragleave', (e) => {
      e.preventDefault();
      const dropArea = e.target.closest('.ui-area-drop');
      if (dropArea) {
        dropArea.classList.remove("ui-area-drop-have");
        const waitingEl = dropArea.querySelector(".ui-area-waiting");
        if (waitingEl) {
          waitingEl.innerHTML = i18n.__('waiting');
        }
      }
    });

    document.addEventListener('dragover', (e) => {
      e.preventDefault();
    });

    document.addEventListener('drop', (e) => {
      e.preventDefault();
      const dropArea = e.target.closest('.ui-area-drop');
      if (dropArea) {
        dropArea.classList.remove("ui-area-drop-have");
        this.filesArray = [];
        this.diff = 0;

        // 处理拖放的文件和文件夹
        const items = e.dataTransfer.items;
        if (items) {
          this._filterFiles(items);
        } else {
          // 降级处理：如果不支持 items，则直接处理文件
          const files = e.dataTransfer.files;
          for (let i = 0; i < files.length; i++) {
            const file = files[i];
            if (file.type.indexOf("image") > -1 ||
                file.type.indexOf("css") > -1 ||
                file.type.indexOf("javascript") > -1 ||
                file.type.indexOf("html") > -1 ||
                file.type.indexOf("mp4") > -1) {
              this.filesArray.push({
                size: file.size,
                name: file.name,
                path: file.path,
                type: file.type
              });
            }
            if (file.name.match(/\.(mov|MOV)$/)) {
              this.filesArray.push({
                size: file.size,
                name: file.name,
                path: file.path,
                type: 'video/mov'
              });
            }
          }
          if (this.filesArray.length > 0) {
            this.status = "drop";
            this._updateState();
            this._delFiles(this.filesArray);
          }
        }
      }
    });
  },
  _filterFiles: function (items) {
    if (items.length === 0) {
      const waitingEl = this.el.querySelector(".ui-area-waiting");
      if (waitingEl) {
        waitingEl.innerHTML = i18n.__('waiting');
      }
      return false;
    }

    if (!this.time) {
      this.time = Date.now();
    }

    // 处理所有拖放的项目
    for (let i = 0; i < items.length; i++) {
      const entry = items[i].webkitGetAsEntry();
      if (entry) {
        this._traverseFileTree(entry);
      } else if (items[i].kind === 'file') {
        // 降级处理：如果不支持 webkitGetAsEntry
        const file = items[i].getAsFile();
        this._handleFile(file);
      }
    }
  },
  _handleFile: function(file) {
    if (!file) return;

    // 检查文件类型
    if (file.type.indexOf("image") > -1 ||
        file.type.indexOf("css") > -1 ||
        file.type.indexOf("javascript") > -1 ||
        file.type.indexOf("html") > -1 ||
        file.type.indexOf("mp4") > -1) {
      this.filesArray.push({
        size: file.size,
        name: file.name,
        path: webUtils.getPathForFile(file) || '', // 在普通 Chrome 中可能没有 path
        type: file.type
      });
    }
    if (file.name.match(/\.(mov|MOV)$/)) {
      this.filesArray.push({
        size: file.size,
        name: file.name,
        path: webUtils.getPathForFile(file) || '', // 在普通 Chrome 中可能没有 path
        type: 'video/mov'
      });
    }
  },
  _traverseFileTree: function (item) {
    const self = this;
    if (item.isFile) {
      item.file((file) => {
        clearTimeout(this.Timer);
        this.Timer = setTimeout(() => {
          if (this.filesArray.length > 0) {
            this.status = "drop";
            this._updateState();
            this._delFiles(this.filesArray);
          } else {
            const waitingEl = this.el.querySelector(".ui-area-waiting");
            if (waitingEl) {
              waitingEl.innerHTML = i18n.__('waiting');
            }
          }
        }, 100);

        this._handleFile(file);
      });
    } else if (item.isDirectory) {
      const dirReader = item.createReader();
      const readEntries = function () {
        dirReader.readEntries(function (entries) {
          if (entries.length) {
            for (let i = 0; i < entries.length; i++) {
              self._traverseFileTree(entries[i]);
            }
            readEntries(); // 继续读取，直到所有条目都被处理
          }
        });
      };
      readEntries();
    }
  },
  _sharp: function (filePath) {
    return new Promise((resolve, reject) => {
      if (maxWidth > 0 && maxHeight < 1) {
        // Read input image metadata
        sharp(filePath)
          .metadata()
          .then(metadata => {
            // If image width exceeds target width, resize it proportionally
            if (metadata.width > maxWidth) {
              return sharp(filePath)
                .resize({width: Number(maxWidth)})
                .toBuffer(function (err, buffer) {
                  fs.writeFile(filePath, buffer, function (e) {
                    console.log('Image has been resized to width ' + maxWidth + ' pixels');
                    resolve()
                  });
                })
            } else {
              console.log('Image width does not exceed ' + maxWidth + ' pixels, no resizing needed');
              resolve()
            }
          })
          .catch(err => {
            console.error('Failed to read image metadata:', err);
            reject()
          });
      } else if (maxWidth < 1 && maxHeight > 0) {
        // Read input image metadata
        sharp(filePath)
          .metadata()
          .then(metadata => {
            // If image width exceeds target width, resize it proportionally
            if (metadata.height > maxHeight) {
              return sharp(filePath)
                .resize({height: Number(maxHeight)})
                .toBuffer(function (err, buffer) {
                  fs.writeFile(filePath, buffer, function (e) {
                    console.log('Image has been resized to height ' + maxHeight + ' pixels');
                    resolve()
                  });
                })
            } else {
              console.log('Image width does not exceed ' + maxHeight + ' pixels, no resizing needed');
              resolve()
            }
          })
          .catch(err => {
            console.error('Failed to read image metadata:', err);
            reject()
          });
      } else if (maxWidth > 0 && maxHeight > 0) {
        sharp(filePath)
          .metadata()
          .then(metadata => {
            // If image width exceeds target width, resize it proportionally
            if (metadata.width > maxWidth) {
              return sharp(filePath)
                .resize({width: Number(maxWidth)})
                .toBuffer(function (err, buffer) {
                  fs.writeFile(filePath, buffer, function (e) {
                    console.log('Image has been resized to width ' + maxWidth + ' pixels');
                    resolve()
                  });
                })
            } else {
              console.log('Image width does not exceed ' + maxHeight + ' pixels, no resizing needed');
              resolve()
            }
          })
          .catch(err => {
            console.error('Failed to read image metadata:', err);
            reject()
          });
      } else {
        resolve()
      }
    });
  },
  _delFiles: function () {
    let p = 0;
    let pie = new Pie(),
      index = 0,
      self = this,
      len = this.filesArray.length;
    
    // Ensure DOM is ready before setting initial progress
    // Use requestAnimationFrame to ensure DOM is painted
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        pie.set(0);
      });
    });
    
    const obj = new Proxy({count: 0}, {
      get: function (target, propKey, receiver) {
        return Reflect.get(target, propKey, receiver);
      },
      set: function (target, propKey, value, receiver) {
        Reflect.set(target, propKey, value, receiver);
        if (target.count < 5) {
          filesHandle(index)
        }
      }
    });

    function filesHandle(i) {
      if (i + 1 > len) return;
      index++;
      const filePath = self.filesArray[i].path;
      const fileDirname = path.dirname(filePath);
      const fileBasename = path.basename(filePath);
      const extension = path.extname(filePath);
      const fileSourcePath = path.join(fileDirname, 'source', fileBasename);

      const name = path.basename(filePath, `${extension}`);
      const targetPath = path.join(fileDirname, `${name}.min${extension}`);
      const options = [];
      //writeFile
      if (backup) {
        //mkdir
        self._mkdirSync(path.join(fileDirname, 'source'));
        if (self.filesArray[i].type.indexOf("image") > -1) {
          !fs.existsSync(fileSourcePath) && fs.writeFileSync(fileSourcePath, fs.readFileSync(filePath));
        } else {
          fs.writeFileSync(fileSourcePath, fs.readFileSync(filePath));
        }
      }
      switch (self.filesArray[i].type) {
        case "image/svg+xml":
          imagemin([filePath], fileDirname, {
            plugins: [
              imageminSvgo({})
            ]
          }).then(files => {
            runSucceed(i, [
              {size: getFilesizeInBytes(filePath)}
            ]);
          }, err => {
            runSkip(i, err)
          });
          break;
        case "image/jpeg":
          compressJpeg(filePath).then(buffer => {
            runSucceed(i, [{data: buffer}], "img");
          }, err => {
            runSkip(i, err);
          });
          break;
        case "image/png":
          self._sharp(filePath).finally(
            () => {
              imagemin([filePath], fileDirname, {
                plugins: [
                  imageminOptipng({optimizationLevel: 2}),//OptiPNG 无损压缩算法
                  imageminPngquant({
                    quality: png,
                  })//Pngquant 有损压缩算法
                ]
              }).then(files => {
                runSucceed(i, files, "img");
              }, err => {
                runSkip(i, err)
              });
            }
          );
          break;
        case "image/gif":
          self._sharp(filePath).finally(
            () => {
              imagemin([filePath], fileDirname, {
                plugins: [imageminGifsicle()]
              }).then(files => {
                runSucceed(i, files, "img");
              }, err => {
                runSkip(i, err)
              });
            }
          )

          break;
        case "image/webp":
          self._sharp(filePath).finally(
            () => {
              imagemin([filePath], fileDirname, {
                plugins: [
                  imageminWebp({quality: webpValue || 85})
                ]
              }).then(files => {
                runSucceed(i, files, "img");
              }, err => {
                runSkip(i, err)
              });
            }
          )

          break;
        case "text/css":
          gulp.src(filePath).pipe(cleanCSS({compatibility: 'ie8'})).pipe(rename({suffix: '.min'})).pipe(gulp.dest(fileDirname)).on('end', function () {
            runSucceed(i, [
              {
                size: getFilesizeInBytes(
                  `${path.dirname(filePath)}/${path.parse(filePath).name}.min${path.parse(filePath).ext}`
                )
              }
            ]);
          });
          break;
        case "text/javascript":
          gulp.src(filePath).pipe(uglify()).pipe(rename({suffix: '.min'})).pipe(gulp.dest(fileDirname)).on('end', function () {
            runSucceed(i, [
              {
                size: getFilesizeInBytes(
                  `${path.dirname(filePath)}/${path.parse(filePath).name}.min${path.parse(filePath).ext}`
                )
              }
            ]);
          });
          break;
        case "text/html":
          gulp.src(filePath).pipe(htmlmin({collapseWhitespace: true})).pipe(gulp.dest(fileDirname)).on('end', function () {
            runSucceed(i, [
              {size: getFilesizeInBytes(filePath)}
            ]);
          });
          break;
        case "video/mp4": {
          console.log('Starting MP4 processing...');
          options.push('-crf 28');
          if (maxHeightVideo > 0) {
            options.push(`-vf scale=-2:${maxHeightVideo}`);
          }
          
          // Get video duration first, then start processing
          console.log('Calling ffprobe for:', filePath);
          ffmpeg.ffprobe(filePath, (err, metadata) => {
            let videoDuration = 0;
            if (err) {
              console.error('ffprobe error:', err);
            } else {
              console.log('ffprobe success, metadata format:', metadata ? metadata.format : 'no format');
            }
            if (!err && metadata && metadata.format && metadata.format.duration) {
              videoDuration = metadata.format.duration;
              console.log('Video duration:', videoDuration, 'seconds');
            } else {
              console.warn('Could not get video duration, progress will not be shown');
            }
            
            const mp4Command = ffmpeg()
              .input(filePath)
              .fps(30)
              .outputOptions(options)
              .on('progress', (progress) => {
                try {
                  if (progress && progress.timemark) {
                    if (videoDuration > 0) {
                      // Parse timemark (format: "00:00:05.73")
                      const timemarkParts = progress.timemark.split(':');
                      const hours = parseInt(timemarkParts[0]) || 0;
                      const minutes = parseInt(timemarkParts[1]) || 0;
                      const seconds = parseFloat(timemarkParts[2]) || 0;
                      let currentTime = hours * 3600 + minutes * 60 + seconds;
                      if (currentTime < 0) {
                        currentTime = 0;
                      }
                      const videoPercent = Math.min(100, (currentTime / videoDuration) * 100);
                      const currentProgress = ((p / len) * 100 + (1 / len) * videoPercent).toFixed(0);
                      console.log('Video progress:', currentProgress + '%');
                      
                      if (pie && typeof pie.set === 'function') {
                        pie.set(currentProgress);
                      }
                    }
                  }
                } catch (err) {
                  console.error('Error updating video progress:', err);
                }
              })
              .on('end', () => {
                console.log('FFmpeg has finished.');
                runSucceed(i, [
                  {size: getFilesizeInBytes(targetPath)}
                ]);
              })
              .on('error', (error) => {
                console.error('FFmpeg error:', error);
                runSkip(i, error);
              });
            
            mp4Command.saveToFile(targetPath);
          });
          break;
        }
        case "video/mov": {
          console.log('Starting MOV processing...');
          options.push('-crf 28');
          options.push('-c:v libx264');
          //-c:a copy 选项用于直接复制音频流，而不对音频进行重新编码
          options.push('-c:a copy');
          if (maxHeightVideo > 0) {
            options.push(`-vf scale=-2:${maxHeightVideo}`);
          }
          
          // Get video duration first, then start processing
          console.log('Calling ffprobe for:', filePath);
          ffmpeg.ffprobe(filePath, (err, metadata) => {
            let videoDuration = 0;
            if (err) {
              console.error('ffprobe error:', err);
            } else {
              console.log('ffprobe success, metadata format:', metadata ? metadata.format : 'no format');
            }
            if (!err && metadata && metadata.format && metadata.format.duration) {
              videoDuration = metadata.format.duration;
              console.log('Video duration:', videoDuration, 'seconds');
            } else {
              console.warn('Could not get video duration, progress will not be shown');
            }
            
            const movCommand = ffmpeg()
              .input(filePath)
              .fps(30)
              .outputOptions(options)
              .on('progress', (progress) => {
                try {
                  if (progress && progress.timemark) {
                    if (videoDuration > 0) {
                      // Parse timemark (format: "00:00:05.73")
                      const timemarkParts = progress.timemark.split(':');
                      const hours = parseInt(timemarkParts[0]) || 0;
                      const minutes = parseInt(timemarkParts[1]) || 0;
                      const seconds = parseFloat(timemarkParts[2]) || 0;
                      const currentTime = hours * 3600 + minutes * 60 + seconds;
                      
                      const videoPercent = Math.min(100, (currentTime / videoDuration) * 100);
                      const currentProgress = ((p / len) * 100 + (1 / len) * videoPercent).toFixed(0);
                      console.log('Video progress:', currentProgress + '%');
                      
                      if (pie && typeof pie.set === 'function') {
                        pie.set(currentProgress);
                      }
                    }
                  }
                } catch (err) {
                  console.error('Error updating video progress:', err);
                }
              })
              .on('end', () => {
                console.log('FFmpeg has finished.');
                runSucceed(i, [
                  {size: getFilesizeInBytes(targetPath)}
                ]);
              })
              .on('error', (error) => {
                console.error('FFmpeg error:', error);
                runSkip(i, error);
              });
            
            movCommand.saveToFile(targetPath);
          });
          break;
        }
        default:
          runSkip(i);
      }
      obj.count++;
    }

    function runSucceed(i, files, type) {
      self.filesArray[i].time = new Date().toString();
      if (type === "img") {
        if (files) {
          self.filesArray[i].optimized = files[0] ? files[0].data.length : self.filesArray[i].size;
        }
      } else {
        self.filesArray[i].optimized = files[0] ? files[0].size : self.filesArray[i].size;
      }
      p++;
      pie.set(((p / len) * 100).toFixed(0));
      obj.count--;
      if (p >= len) {
        self._finished(len);
      }
    }

    function runSkip(i, err) {
      self.filesArray[i].time = new Date().toString();
      console.log(i, err)
      self.filesArray[i].skip = true;
      self.filesArray[i].optimized = self.filesArray[i].size;
      p++;
      pie.set(((p / len) * 100).toFixed(0));
      obj.count--;
      if (p >= len) {
        self._finished(len);
      }
    }

    if (len > 0) {
      filesHandle(0)
    }
  },
  _finished: function (num) {
    this.status = "waiting";
    this._updateState();
    console.log(this.filesArray)
    let log = "";
    this.filesArray.forEach(function (file) {
      this.diff += file.size - file.optimized;
      const fileDiff = file.size - file.optimized;
      log += `${file.time} ${file.name} ${file.size}B - ${file.optimized}B = ${fileDiff}B ${this.skip ? "skip" : ""} \n`
    }.bind(this));
    this._updateProgress(num);
    ipcRenderer.send('set-share', window.shareCount + 1, window.shareSize + this.diff);

    const maxSizeInBytes = 1024 * 1024; // 1MB
    const logPath = path.join(getUserHome(), 'hummingbird-log.txt');
    fs.stat(logPath, (err, stats) => {
      if (err) {
        console.error("Error occurred while getting file stats:", err);
        return;
      }
      if (stats.size > maxSizeInBytes) {
        // File size exceeds 1MB, clear its content
        fs.truncate(logPath, 0, (truncateErr) => {
          if (truncateErr) {
            console.error("Error occurred while truncating file:", truncateErr);
            return;
          }
          console.log("File content cleared successfully.");
        });
      }
      fs.appendFile(logPath, log, err => {
        if (err) {
          console.error(err);
        } else {
          // done!
        }
      });
    });
  },
  _mkdirSync: function (path) {
    try {
      fs.mkdirSync(path)
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  },
  _updateState: function () {
    if (this.el) {
      this.el.querySelector('.ui-area-main').innerHTML = this.statusHtml[this.status];
    }
  },
  _updateProgress: function(num) {
    const waitingEl = this.el.querySelector(".ui-area-waiting");
    if (waitingEl) {
      waitingEl.innerHTML = `${num} ${i18n.__('after')} ${(this.diff / (1024)).toFixed(3)}KB`;
    }
  }
}
module.exports = App;
