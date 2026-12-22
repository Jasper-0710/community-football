'use strict'
const GENDERS=['male','female','unspecified']
const DATE=/^\d{4}-\d{2}-\d{2}$/
const CHECK_WEIGHTS=[7,9,10,5,8,4,2,1,6,3,7,9,10,5,8,4,2]
const CHECK_MAP='10X98765432'
function validDate(value){if(typeof value!=='string'||!DATE.test(value))return false;const d=new Date(`${value}T00:00:00.000Z`);return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value}
function maskIdentity(value){return value?`${value.slice(0,3)}***********${value.slice(-4)}`:''}
function validateId(value,birthDate){if(!value)return '';if(typeof value!=='string')throw new Error('身份证号码格式不正确，请核对18位号码。');const id=value.trim().toUpperCase();if(!/^\d{17}[\dX]$/.test(id)||!validDate(`${id.slice(6,10)}-${id.slice(10,12)}-${id.slice(12,14)}`))throw new Error('身份证号码格式不正确，请核对18位号码。');const sum=CHECK_WEIGHTS.reduce((n,w,i)=>n+Number(id[i])*w,0);if(CHECK_MAP[sum%11]!==id[17])throw new Error('身份证号码校验未通过，请核对后再保存。');const fromId=`${id.slice(6,10)}-${id.slice(10,12)}-${id.slice(12,14)}`;if(birthDate&&birthDate!==fromId)throw new Error('出生日期与身份证号码不一致。');return id}
function ageOn(birthDate,referenceDate){if(!validDate(birthDate)||!validDate(referenceDate))return null;const [by,bm,bd]=birthDate.split('-').map(Number),[ry,rm,rd]=referenceDate.split('-').map(Number);return ry-by-((rm<bm||(rm===bm&&rd<bd))?1:0)}
function validatePlayerProfile(value){if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('球员资料格式不正确。');const gender=value.gender||'unspecified',birthDate=value.birthDate||'';if(!GENDERS.includes(gender))throw new Error('请选择球员性别。');if(birthDate&&!validDate(birthDate))throw new Error('出生日期格式不正确。');if(birthDate&&birthDate>new Date().toISOString().slice(0,10))throw new Error('出生日期不能晚于今天。');const idNumber=validateId(value.idNumber||'',birthDate);return {gender,birthDate,idNumber}}
function imageMime(bytes){if(!Buffer.isBuffer(bytes))return '';if(bytes.length>=3&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)return 'image/jpeg';if(bytes.length>=8&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';return ''}
function imageBytes(data,mime){if(typeof data!=='string'||data.length<16||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data))throw new Error('照片内容无法识别，仅支持JPG或PNG图片。');const bytes=Buffer.from(data,'base64');if(bytes.length>256*1024)throw new Error('照片压缩后超过256KB，请换一张较小的照片。');const detected=imageMime(bytes);if(!detected)throw new Error('照片格式不支持，仅支持JPG或PNG图片。');return bytes}
module.exports={GENDERS,validDate,maskIdentity,validateId,ageOn,validatePlayerProfile,imageBytes,imageMime}
