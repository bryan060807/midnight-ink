import { readFileSync } from 'node:fs';
import { describe,expect,it } from 'vitest';
import { prepareDesignAcceptanceSql,validateDesignResumeReport,designRollbackCatalogTables,assertDesignRollbackCatalog } from '../scripts/body-studio/design-postgres-acceptance';
const sql=readFileSync(new URL('../docs/design-studio/migrations/006_design_studio.sql',import.meta.url),'utf8');
describe('optional protected Design Studio acceptance extension',()=>{
  it('expects the baseline DesignProject table after 006 rolls back and rejects every surviving 006 table',()=>{
    const baseline=readFileSync(new URL('../migrations/postgresql/001_initial.sql',import.meta.url),'utf8');
    expect(baseline).toContain('CREATE TABLE "DesignProject"');
    const added=[...sql.matchAll(/CREATE TABLE "([^"]+)"/g)].map(match=>match[1]).sort();
    expect(designRollbackCatalogTables.filter(name=>name!=='DesignProject').sort()).toEqual(added);
    expect(()=>assertDesignRollbackCatalog(['DesignProject'])).not.toThrow();
    for(const table of added)expect(()=>assertDesignRollbackCatalog(['DesignProject',table])).toThrow();
    expect(()=>assertDesignRollbackCatalog([])).toThrow();
  });
  it('derives only the exact GRANT recipient and preserves the full transaction',()=>{
    const derived=prepareDesignAcceptanceSql(sql);
    expect(derived.replace('TO mi_bs_test;','TO midnight_ink_app;')).toBe(sql);
    expect(derived).toMatch(/^BEGIN;\s*$/m);expect(derived).toMatch(/^COMMIT;\s*$/m);
  });
  it('rejects missing, ambiguous and unrelated runtime role references',()=>{
    expect(()=>prepareDesignAcceptanceSql(sql.replace('TO midnight_ink_app;','TO another_role;'))).toThrow();
    expect(()=>prepareDesignAcceptanceSql(sql+'\n-- midnight_ink_app')).toThrow();
    expect(()=>prepareDesignAcceptanceSql(sql+'\nBEGIN;')).toThrow();
  });
  it('keeps the original wrapper approval mode and adds mutually exclusive design mode',()=>{
    const wrapper=readFileSync(new URL('../scripts/body-studio/operator-postgres-acceptance.ps1',import.meta.url),'utf8');
    expect(wrapper).toContain('[switch]$ApprovedPostgresAcceptance,[switch]$ApprovedDesignStudioAcceptance');
    expect(wrapper).toContain('[bool]$ApprovedPostgresAcceptance -eq [bool]$ApprovedDesignStudioAcceptance');
    expect(wrapper).toContain("$bsChildEnv['DESIGN_STUDIO_ACCEPTANCE_APPROVED']");
    expect(wrapper).not.toContain('DROP SCHEMA');
  });
  it('resumes only 33 passed checks plus the final failed rollback with matching target and SQL',()=>{
    const id='a'.repeat(32),migrations=Array.from({length:5},(_,i)=>({filename:String(i),sha256:'b'.repeat(64)})),resources={postgresIP:'172.18.0.2',postgresId:'fixed-test-container'};
    const report={runId:id,status:'FAIL_OR_BLOCKED',designStudioAcceptance:true,phase:'standalone_migration_failure_rolls_back_ddl',category:'acceptance_check_failed',schemas:[{name:'test_bs_'+id,state:'created-retained'},{name:'test_bs_rollback_'+id,state:'created-retained'}],checks:[...Array.from({length:33},(_,i)=>({name:'check_'+i,status:'PASS'})),{name:'standalone_migration_failure_rolls_back_ddl',status:'FAIL'}],migrations,resources};
    expect(validateDesignResumeReport(report,id,migrations,resources).checks).toHaveLength(34);
    expect(validateDesignResumeReport(report,id,migrations.map(m=>({...m,registration:'standalone-test-only',derivedSha256:'d'.repeat(64)})),resources).checks).toHaveLength(34);
    expect(()=>validateDesignResumeReport({...report,checks:report.checks.map((c,i)=>i===3?{...c,status:'FAIL'}:c)},id,migrations,resources)).toThrow();
    expect(()=>validateDesignResumeReport(report,id,migrations,{...resources,postgresId:'different-target'})).toThrow();
    expect(()=>validateDesignResumeReport(report,id,migrations.map((m,i)=>i===4?{...m,sha256:'c'.repeat(64)}:m),resources)).toThrow();
    expect(()=>validateDesignResumeReport({...report,phase:'earlier_failure'},id,migrations,resources)).toThrow();
  });
});
